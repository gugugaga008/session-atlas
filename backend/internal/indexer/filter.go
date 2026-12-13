package indexer

// Filtering and multi-column sorting engine.
//
// Layer 1: the compact toolbar fields (device / agents / project / formats /
// quality switches / search / time field + half-open range) are ANDed.
// Layer 2: the advanced condition builder is evaluated with AND or OR and then
// ANDed with layer 1, exactly as documented in 02-backend-and-ipc-contract.md.
//
// The "activity" time field uses the deduped minute-bucket stream so a
// cross-day session matches any day it had activity, in O(log K) per row.

import (
	"sort"
	"strconv"
	"strings"
	"time"

	"sessionatlas/internal/protocol"
)

const maxFilterConditions = 32

var booleanConditionFields = map[string]bool{
	"has_tool_calls": true,
	"has_thinking":   true,
	"local":          true,
	"recovered":      true,
	"auxiliary":      true,
}

var dateConditionFields = map[string]bool{
	"last_activity": true,
	"last_message":  true,
	"created":       true,
	"mtime":         true,
}

var textConditionFields = map[string]bool{
	"title":         true,
	"project":       true,
	"cwd":           true,
	"model":         true,
	"relative_path": true,
	"agent":         true,
	"account":       true,
	"device":        true,
}

var numberConditionFields = map[string]bool{
	"turns": true,
	"size":  true,
}

type listFilter struct {
	agents       []string
	account      string
	deviceID     string
	deviceScope  string
	project      string
	query        string
	sinceCutoff  int64
	formats      []string
	hideEmpty    bool
	hideSingle   bool
	onlyTools    bool
	onlyThinking bool
	includeAux   bool

	timeField    string
	timeFrom     int64
	timeTo       int64
	hasTimeRange bool

	conditions  []protocol.FilterCondition
	condLogic   string
	deviceNames map[string]string
	searchMode  string
	ftsMatches  map[string]ftsMatchInfo
}

func buildListFilter(req protocol.SessionListRequest, nowNanos int64, index *fileMetadataIndex) listFilter {
	mode := strings.ToLower(strings.TrimSpace(req.SearchMode))
	switch mode {
	case "meta", "fulltext", "hybrid":
	default:
		mode = "hybrid"
	}
	filter := listFilter{
		account:      strings.TrimSpace(req.Account),
		deviceID:     strings.TrimSpace(req.DeviceID),
		deviceScope:  strings.ToLower(strings.TrimSpace(req.DeviceScope)),
		project:      strings.TrimSpace(req.Project),
		query:        strings.ToLower(strings.TrimSpace(req.Query)),
		hideEmpty:    req.HideEmpty,
		hideSingle:   req.HideSingle,
		onlyTools:    req.OnlyTools,
		onlyThinking: req.OnlyThinking,
		includeAux:   req.IncludeAux,
		timeField:    normalizeTimeField(req.TimeField),
		condLogic:    "and",
		deviceNames:  map[string]string{},
		searchMode:   mode,
	}
	if index != nil {
		for _, s := range index.Sources {
			if label := strings.TrimSpace(s.DeviceLabel); label != "" {
				filter.deviceNames[strings.ToLower(s.DeviceID)] = label
			}
		}
	}
	if strings.EqualFold(strings.TrimSpace(req.CondLogic), "or") {
		filter.condLogic = "or"
	}
	for _, agent := range append([]string{req.Agent}, req.Agents...) {
		agent = canonicalAgent(agent)
		if agent == "" || agent == "all" || containsFold(filter.agents, agent) {
			continue
		}
		filter.agents = append(filter.agents, agent)
	}
	for _, format := range req.Formats {
		format = strings.ToLower(strings.TrimSpace(format))
		if format == "" || format == "all" || containsFold(filter.formats, format) {
			continue
		}
		filter.formats = append(filter.formats, format)
	}
	if req.TimeFromMS != nil {
		filter.timeFrom = *req.TimeFromMS
	}
	if req.TimeToMS != nil {
		filter.timeTo = *req.TimeToMS
	}
	filter.hasTimeRange = filter.timeFrom > 0 || filter.timeTo > 0
	if !filter.hasTimeRange && req.SinceDays > 0 {
		// Legacy clients only send SinceDays; keep them fully compatible.
		cutoff := nowNanos - int64(req.SinceDays)*24*int64(time.Hour)
		if cutoff > 0 {
			filter.sinceCutoff = cutoff
		}
	}
	if len(req.Conditions) > maxFilterConditions {
		filter.conditions = req.Conditions[:maxFilterConditions]
	} else {
		filter.conditions = req.Conditions
	}
	return filter
}

func normalizeTimeField(field string) string {
	switch strings.ToLower(strings.TrimSpace(field)) {
	case "last_activity", "last_message", "created", "mtime":
		return strings.ToLower(strings.TrimSpace(field))
	default:
		return "activity"
	}
}

func (f listFilter) matches(fi fileIndexEntry) bool {
	if !f.includeAux && fi.Auxiliary {
		return false
	}
	if f.deviceID != "" && !strings.EqualFold(f.deviceID, "all") {
		if strings.EqualFold(f.deviceID, "local") {
			if !fi.Local {
				return false
			}
		} else if !strings.EqualFold(fi.DeviceID, f.deviceID) {
			return false
		}
	}
	switch f.deviceScope {
	case "local":
		if !fi.Local {
			return false
		}
	case "remote":
		if fi.Local {
			return false
		}
	case "recovered":
		if !fi.Recovered {
			return false
		}
	}
	if len(f.agents) > 0 && !containsFold(f.agents, canonicalAgent(fi.Agent)) {
		return false
	}
	if f.account != "" && !strings.EqualFold(f.account, "all") {
		if strings.EqualFold(f.account, "__unassigned__") || strings.EqualFold(f.account, "unassigned") {
			if strings.TrimSpace(fi.Account) != "" {
				return false
			}
		} else if !strings.EqualFold(strings.TrimSpace(fi.Account), f.account) {
			return false
		}
	}
	if f.project != "" && !strings.EqualFold(fi.Project, f.project) {
		return false
	}
	if len(f.formats) > 0 && !containsFold(f.formats, fi.Format) {
		return false
	}
	if f.sinceCutoff > 0 && fi.MtimeNS < f.sinceCutoff {
		return false
	}
	if f.hideEmpty && fi.Turns <= 0 {
		return false
	}
	if f.hideSingle && fi.Turns < 2 {
		return false
	}
	if f.onlyTools && !fi.HasToolCalls {
		return false
	}
	if f.onlyThinking && !fi.HasThinking {
		return false
	}
	if f.query != "" {
		haystack := strings.ToLower(fi.Title + "\n" + fi.Project + "\n" + fi.RelativePath + "\n" + fi.Agent + "\n" + fi.Account + "\n" + fi.Model + "\n" + fi.Cwd)
		metaMatch := strings.Contains(haystack, f.query)
		_, ftsMatch := f.ftsMatches[enrichmentKey(fi)]
		switch f.searchMode {
		case "meta":
			if !metaMatch {
				return false
			}
		case "fulltext":
			if !ftsMatch {
				return false
			}
		default: // hybrid
			if !metaMatch && !ftsMatch {
				return false
			}
		}
	}
	if !f.timeMatches(fi) {
		return false
	}
	return f.conditionsMatch(fi)
}

/* ------------------------------------------------------------------ */
/* Time model helpers                                                  */
/* ------------------------------------------------------------------ */

func (fi fileIndexEntry) mtimeMS() int64 { return fi.MtimeNS / int64(time.Millisecond) }

func (fi fileIndexEntry) effectiveCreatedMS() int64 {
	if fi.CreatedMS > 0 {
		return fi.CreatedMS
	}
	return fi.mtimeMS()
}

func (fi fileIndexEntry) effectiveLastActivityMS() int64 {
	if fi.LastActivityMS > 0 {
		return fi.LastActivityMS
	}
	return fi.mtimeMS()
}

func (fi fileIndexEntry) effectiveLastMessageMS() int64 {
	if fi.LastMessageMS > 0 {
		return fi.LastMessageMS
	}
	return fi.effectiveLastActivityMS()
}

// timeValue returns the filterable timestamp of a date field. A zero epoch is
// reported as "unknown" (no message timestamp recorded).
func (fi fileIndexEntry) timeValue(field string) (int64, bool) {
	switch normalizeTimeField(field) {
	case "created":
		return fi.effectiveCreatedMS(), true
	case "mtime":
		return fi.mtimeMS(), true
	case "last_activity":
		return fi.effectiveLastActivityMS(), true
	case "last_message":
		if fi.LastMessageMS > 0 {
			return fi.LastMessageMS, true
		}
		return 0, false
	default:
		return fi.effectiveLastActivityMS(), true
	}
}

// activityOverlaps reports whether any activity minute bucket falls inside the
// half-open range [fromMS, toMS). Binary search keeps it at O(log K).
func activityOverlaps(minutes []int64, fromMS, toMS int64) bool {
	if fromMS <= 0 && toMS <= 0 {
		return true
	}
	if len(minutes) == 0 {
		return false
	}
	minBucket := int64(-1 << 62)
	if fromMS > 0 {
		minBucket = fromMS / minuteBucketMS
	}
	maxBucket := int64(1<<62 - 1)
	if toMS > 0 {
		// Half-open: to = 00:00:00 belongs to the previous minute bucket.
		maxBucket = (toMS - 1) / minuteBucketMS
	}
	idx := sort.Search(len(minutes), func(i int) bool { return minutes[i] >= minBucket })
	return idx < len(minutes) && minutes[idx] <= maxBucket
}

func (f listFilter) timeMatches(fi fileIndexEntry) bool {
	if !f.hasTimeRange {
		return true
	}
	if f.timeField == "activity" {
		return activityOverlaps(fi.ActivityMinutes, f.timeFrom, f.timeTo)
	}
	value, ok := fi.timeValue(f.timeField)
	if !ok {
		return false
	}
	if f.timeFrom > 0 && value < f.timeFrom {
		return false
	}
	if f.timeTo > 0 && value >= f.timeTo {
		return false
	}
	return true
}

/* ------------------------------------------------------------------ */
/* Advanced condition builder                                          */
/* ------------------------------------------------------------------ */

func conditionUsable(c protocol.FilterCondition) bool {
	field := strings.ToLower(strings.TrimSpace(c.Field))
	op := strings.ToLower(strings.TrimSpace(c.Op))
	if field == "" || op == "" {
		return false
	}
	switch op {
	case "empty", "not_empty":
		return true
	case "between":
		return c.FromMS != nil || c.ToMS != nil
	case "before", "after":
		return c.FromMS != nil || strings.TrimSpace(c.Value) != ""
	default:
		return strings.TrimSpace(c.Value) != "" || c.NumValue != nil
	}
}

func (f listFilter) conditionsMatch(fi fileIndexEntry) bool {
	if len(f.conditions) == 0 {
		return true
	}
	evaluated := 0
	anyTrue := false
	allTrue := true
	for _, condition := range f.conditions {
		if !conditionUsable(condition) {
			continue // incomplete drafts never filter anything out
		}
		evaluated++
		if conditionMatches(condition, fi, f.deviceNames[strings.ToLower(fi.DeviceID)]) {
			anyTrue = true
		} else {
			allTrue = false
		}
	}
	if evaluated == 0 {
		return true
	}
	if f.condLogic == "or" {
		return anyTrue
	}
	return allTrue
}

func conditionMatches(c protocol.FilterCondition, fi fileIndexEntry, deviceLabel string) bool {
	field := strings.ToLower(strings.TrimSpace(c.Field))
	op := strings.ToLower(strings.TrimSpace(c.Op))
	switch {
	case field == "activity":
		return activityConditionMatches(c, op, fi)
	case dateConditionFields[field]:
		return dateConditionMatches(c, op, fi, field)
	case textConditionFields[field]:
		return textConditionMatches(c, op, textFieldValue(field, fi, deviceLabel))
	case numberConditionFields[field]:
		return numberConditionMatches(c, op, numberFieldValue(field, fi))
	case booleanConditionFields[field]:
		return booleanConditionMatches(c, op, booleanFieldValue(field, fi))
	}
	return false
}

func activityConditionMatches(c protocol.FilterCondition, op string, fi fileIndexEntry) bool {
	from, to := int64(0), int64(0)
	if c.FromMS != nil {
		from = *c.FromMS
	}
	if c.ToMS != nil {
		to = *c.ToMS
	}
	switch op {
	case "between", "":
		return activityOverlaps(fi.ActivityMinutes, from, to)
	case "empty":
		return len(fi.ActivityMinutes) == 0
	case "not_empty":
		return len(fi.ActivityMinutes) > 0
	}
	reference, ok := conditionReferenceMS(c)
	if !ok {
		return false
	}
	switch op {
	case "before":
		return fi.effectiveLastActivityMS() < reference
	case "after":
		return fi.effectiveLastActivityMS() > reference
	}
	return false
}

func conditionReferenceMS(c protocol.FilterCondition) (int64, bool) {
	if c.FromMS != nil && *c.FromMS > 0 {
		return *c.FromMS, true
	}
	if c.ToMS != nil && *c.ToMS > 0 {
		return *c.ToMS, true
	}
	if ms, ok := parseTimestampValue([]byte(strconv.Quote(strings.TrimSpace(c.Value)))); ok {
		return ms, true
	}
	return 0, false
}

func dateConditionMatches(c protocol.FilterCondition, op string, fi fileIndexEntry, field string) bool {
	value, known := fi.timeValue(field)
	// TimeFallback means "no internal timestamp": empty/not_empty must reflect
	// that, while range filters still use the mtime fallback value.
	internallyEmpty := fi.TimeFallback && field != "mtime"
	switch op {
	case "empty":
		return internallyEmpty || !known
	case "not_empty":
		return !internallyEmpty && known
	}
	if !known {
		return false
	}
	from, hasFrom := int64(0), c.FromMS != nil
	if hasFrom {
		from = *c.FromMS
	}
	to, hasTo := int64(0), c.ToMS != nil
	if hasTo {
		to = *c.ToMS
	}
	switch op {
	case "between", "":
		if hasFrom && value < from {
			return false
		}
		if hasTo && value >= to {
			return false
		}
		return true
	case "before":
		reference, ok := conditionReferenceMS(c)
		return ok && value < reference
	case "after":
		reference, ok := conditionReferenceMS(c)
		return ok && value > reference
	}
	return false
}

func textFieldValue(field string, fi fileIndexEntry, deviceLabel string) string {
	switch field {
	case "title":
		return fi.Title
	case "project":
		return fi.Project
	case "cwd":
		return fi.Cwd
	case "model":
		return fi.Model
	case "relative_path":
		return fi.RelativePath
	case "agent":
		return canonicalAgent(fi.Agent)
	case "account":
		return fi.Account
	case "device":
		if deviceLabel != "" {
			return deviceLabel
		}
		return fi.DeviceID
	}
	return ""
}

func textConditionMatches(c protocol.FilterCondition, op, value string) bool {
	needle := strings.TrimSpace(c.Value)
	haystack := strings.ToLower(value)
	target := strings.ToLower(needle)
	switch op {
	case "contains":
		return target != "" && strings.Contains(haystack, target)
	case "not_contains":
		return target == "" || !strings.Contains(haystack, target)
	case "eq", "":
		return strings.EqualFold(value, needle)
	case "neq":
		return !strings.EqualFold(value, needle)
	case "starts_with":
		return target != "" && strings.HasPrefix(haystack, target)
	case "ends_with":
		return target != "" && strings.HasSuffix(haystack, target)
	case "empty":
		return strings.TrimSpace(value) == ""
	case "not_empty":
		return strings.TrimSpace(value) != ""
	}
	return false
}

func numberFieldValue(field string, fi fileIndexEntry) float64 {
	switch field {
	case "turns":
		return float64(fi.Turns)
	case "size":
		return float64(fi.Size)
	}
	return 0
}

func numberConditionMatches(c protocol.FilterCondition, op string, value float64) bool {
	target := 0.0
	if c.NumValue != nil {
		target = *c.NumValue
	} else {
		parsed, err := strconv.ParseFloat(strings.TrimSpace(c.Value), 64)
		if err != nil {
			return true // incomplete draft: never hide rows
		}
		target = parsed
	}
	switch op {
	case "eq":
		return value == target
	case "neq":
		return value != target
	case "gt":
		return value > target
	case "gte":
		return value >= target
	case "lt":
		return value < target
	case "lte":
		return value <= target
	}
	return false
}

func booleanFieldValue(field string, fi fileIndexEntry) bool {
	switch field {
	case "has_tool_calls":
		return fi.HasToolCalls
	case "has_thinking":
		return fi.HasThinking
	case "local":
		return fi.Local
	case "recovered":
		return fi.Recovered
	case "auxiliary":
		return fi.Auxiliary
	}
	return false
}

func booleanConditionMatches(c protocol.FilterCondition, op string, value bool) bool {
	if op != "" && op != "eq" && op != "neq" {
		return false
	}
	target := strings.EqualFold(strings.TrimSpace(c.Value), "true")
	matches := value == target
	if op == "neq" {
		return !matches
	}
	return matches
}

/* ------------------------------------------------------------------ */
/* Multi-column sorting                                                */
/* ------------------------------------------------------------------ */

func normalizeSortField(field string) string {
	switch strings.ToLower(strings.TrimSpace(field)) {
	case "", "recent", "last_activity":
		return "last_activity"
	case "last_message", "created", "mtime", "turns", "size", "title",
		"project", "agent", "account", "device", "model", "format":
		return strings.ToLower(strings.TrimSpace(field))
	default:
		return "last_activity"
	}
}

func defaultSortDir(field string) string {
	switch normalizeSortField(field) {
	case "title", "project", "agent", "account", "device", "model", "format":
		return "asc"
	default:
		return "desc"
	}
}

func entryKey(fi fileIndexEntry) string {
	return fi.DeviceID + "|" + fi.SourceID + "|" + fi.RelativePath
}

func entryStringValue(fi fileIndexEntry, field string) string {
	switch field {
	case "title":
		return strings.ToLower(fi.Title)
	case "project":
		return strings.ToLower(fi.Project)
	case "agent":
		return canonicalAgent(fi.Agent)
	case "account":
		return strings.ToLower(fi.Account)
	case "device":
		return strings.ToLower(fi.DeviceID)
	case "model":
		return strings.ToLower(fi.Model)
	case "format":
		return strings.ToLower(fi.Format)
	}
	return ""
}

func entryNumericValue(fi fileIndexEntry, field string) int64 {
	switch field {
	case "last_message":
		return fi.effectiveLastMessageMS()
	case "created":
		return fi.effectiveCreatedMS()
	case "mtime":
		return fi.mtimeMS()
	case "turns":
		return int64(fi.Turns)
	case "size":
		return fi.Size
	default:
		return fi.effectiveLastActivityMS()
	}
}

// sortEntries applies the requested column + direction with a deterministic
// tie-break so paging stays stable across requests.
func sortEntries(entries []fileIndexEntry, sortField, sortDir string) {
	field := normalizeSortField(sortField)
	dir := strings.ToLower(strings.TrimSpace(sortDir))
	desc := defaultSortDir(field) == "desc"
	switch dir {
	case "asc":
		desc = false
	case "desc":
		desc = true
	}
	less := func(i, j int) bool {
		var cmp int
		if textConditionFields[field] || field == "format" {
			left, right := entryStringValue(entries[i], field), entryStringValue(entries[j], field)
			cmp = strings.Compare(left, right)
		} else {
			left, right := entryNumericValue(entries[i], field), entryNumericValue(entries[j], field)
			switch {
			case left < right:
				cmp = -1
			case left > right:
				cmp = 1
			}
		}
		if cmp != 0 {
			if desc {
				return cmp > 0
			}
			return cmp < 0
		}
		// Stable secondary order: most recent activity first, then key.
		la, lb := entries[i].effectiveLastActivityMS(), entries[j].effectiveLastActivityMS()
		if la != lb {
			return la > lb
		}
		return entryKey(entries[i]) < entryKey(entries[j])
	}
	sort.SliceStable(entries, less)
}

// filterEntries returns every matching entry (no pagination) for list and
// export alike, so both always operate on the exact same hit set.
func filterEntries(index *fileMetadataIndex, filter listFilter) []fileIndexEntry {
	matches := make([]fileIndexEntry, 0, len(index.Files))
	for _, f := range index.Files {
		if filter.matches(f) {
			matches = append(matches, f)
		}
	}
	return matches
}
