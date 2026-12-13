package indexer

// Five-dimensional time modeling: a streaming, read-only scan that
// extracts created / last-activity / last-message timestamps plus a deduped
// activity minute-bucket stream from every session file.
//
// The full parser collects this model in its existing read pass. The standalone
// scanner remains for bounded auxiliary parses and timestamp-focused tooling.

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"os"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/klauspost/compress/zstd"
)

const (
	// timestampLineLimit caps one JSONL line kept in memory. Longer lines
	// (huge tool results) are skipped instead of aborting the scan.
	timestampLineLimit = 256 * 1024
	// jsonDocumentLimit bounds a single .json document context read.
	jsonDocumentLimit = 32 << 20
	// minuteBucketMS is the activity granularity (one bucket per minute).
	minuteBucketMS = int64(60 * 1000)
)

// sessionTimestamps is the persisted time model of one indexed session.
type sessionTimestamps struct {
	CreatedMS       int64
	LastActivityMS  int64
	LastMessageMS   int64
	ActivityMinutes []int64
	Fallback        bool
}

// tsRecord is the minimal per-record shape shared by every supported agent.
// It deliberately keeps only timestamp-bearing fields so message bodies are
// never materialized while scanning.
type tsRecord struct {
	Type       string          `json:"type"`
	Role       string          `json:"role"`
	Source     string          `json:"source"`
	Timestamp  json.RawMessage `json:"timestamp"`
	Time       json.RawMessage `json:"time"`
	CreatedAt  json.RawMessage `json:"created_at"`
	CreatedAt2 json.RawMessage `json:"createdAt"`
	Ts         json.RawMessage `json:"ts"`
	Message    *tsRecord       `json:"message"`
	Payload    *tsRecord       `json:"payload"`
	Data       *tsRecord       `json:"data"`
}

type timestampAccumulator struct {
	created       int64
	lastActivity  int64
	lastMessage   int64
	seenTimestamp bool
	minutes       map[int64]struct{}
}

func newTimestampAccumulator() *timestampAccumulator {
	return &timestampAccumulator{minutes: map[int64]struct{}{}}
}

func (a *timestampAccumulator) observeTS(ts int64) {
	if ts <= 0 {
		return
	}
	a.seenTimestamp = true
	if a.created == 0 || ts < a.created {
		a.created = ts
	}
	if ts > a.lastActivity {
		a.lastActivity = ts
	}
	a.minutes[ts/minuteBucketMS] = struct{}{}
}

func (a *timestampAccumulator) result(mtimeNS int64) sessionTimestamps {
	if !a.seenTimestamp {
		return fallbackTimestamps(mtimeNS)
	}
	minutes := make([]int64, 0, len(a.minutes))
	for bucket := range a.minutes {
		minutes = append(minutes, bucket)
	}
	sort.Slice(minutes, func(i, j int) bool { return minutes[i] < minutes[j] })
	return sessionTimestamps{
		CreatedMS:       a.created,
		LastActivityMS:  a.lastActivity,
		LastMessageMS:   a.lastMessage,
		ActivityMinutes: minutes,
	}
}

// fallbackTimestamps marks a file without any internal timestamp; mtime keeps
// it visible to range filters instead of silently dropping it.
func fallbackTimestamps(mtimeNS int64) sessionTimestamps {
	mtimeMS := mtimeNS / int64(time.Millisecond)
	if mtimeMS <= 0 {
		mtimeMS = time.Now().UnixMilli()
	}
	return sessionTimestamps{
		CreatedMS:       mtimeMS,
		LastActivityMS:  mtimeMS,
		LastMessageMS:   mtimeMS,
		ActivityMinutes: []int64{mtimeMS / minuteBucketMS},
		Fallback:        true,
	}
}

// firstTimestamp reports the first parseable timestamp field of one record.
func (r *tsRecord) firstTimestamp() (int64, bool) {
	for _, raw := range []json.RawMessage{r.Timestamp, r.Time, r.CreatedAt, r.CreatedAt2, r.Ts} {
		if ms, ok := parseTimestampValue(raw); ok {
			return ms, true
		}
	}
	return 0, false
}

func (r *tsRecord) isMessageRecord() bool {
	if isMessageKind(r.Role) || isMessageKind(r.Type) || isMessageKind(r.Source) {
		return true
	}
	switch strings.ToLower(strings.TrimSpace(r.Type)) {
	case "user/message", "assistant/message":
		return true
	}
	return false
}

func isMessageKind(v string) bool {
	switch strings.ToLower(strings.TrimSpace(v)) {
	case "user", "human", "assistant", "model", "ai":
		return true
	}
	return false
}

func (a *timestampAccumulator) visit(rec *tsRecord) {
	if rec == nil {
		return
	}
	if ts, ok := rec.firstTimestamp(); ok {
		a.observeTS(ts)
		if rec.isMessageRecord() && ts > a.lastMessage {
			a.lastMessage = ts
		}
	}
	a.visit(rec.Message)
	a.visit(rec.Payload)
	a.visit(rec.Data)
}

// parseTimestampValue accepts RFC3339 strings, epoch seconds and epoch ms.
func parseTimestampValue(raw json.RawMessage) (int64, bool) {
	if len(raw) == 0 {
		return 0, false
	}
	trimmed := strings.TrimSpace(string(raw))
	if trimmed == "" || trimmed == "null" {
		return 0, false
	}
	if trimmed[0] == '"' {
		var s string
		if json.Unmarshal(raw, &s) != nil {
			return 0, false
		}
		return parseTimestampString(s)
	}
	if n, err := strconv.ParseFloat(trimmed, 64); err == nil {
		return epochToMillis(n), true
	}
	// Some transcripts store the time as a quoted number.
	if s, err := strconv.Unquote(trimmed); err == nil {
		if n, err := strconv.ParseFloat(strings.TrimSpace(s), 64); err == nil {
			return epochToMillis(n), true
		}
	}
	return 0, false
}

func epochToMillis(n float64) int64 {
	if n <= 0 {
		return 0
	}
	if n < 1e11 { // 10-digit epoch seconds
		return int64(n * 1000)
	}
	return int64(n)
}

var timestampLayouts = []string{
	time.RFC3339Nano,
	time.RFC3339,
	"2006-01-02T15:04:05.999999999",
	"2006-01-02T15:04:05",
	"2006-01-02 15:04:05.999999999",
	"2006-01-02 15:04:05",
	"2006-01-02",
}

func parseTimestampString(s string) (int64, bool) {
	s = strings.TrimSpace(s)
	if s == "" {
		return 0, false
	}
	for _, layout := range timestampLayouts {
		if t, err := time.Parse(layout, s); err == nil {
			return t.UnixMilli(), true
		}
	}
	return 0, false
}

// scanSessionTimestamps walks one session file read-only. Files without any
// internal timestamp (markdown, plain text, binary, or timestamp-less JSONL)
// fall back to the file mtime with TimeFallback = true.
func scanSessionTimestamps(p, rel, _ string, mtimeNS int64) sessionTimestamps {
	format := FormatOf(rel)
	if format != "jsonl" && format != "json" {
		return fallbackTimestamps(mtimeNS)
	}
	f, err := os.Open(p)
	if err != nil {
		return fallbackTimestamps(mtimeNS)
	}
	defer f.Close()

	var reader io.Reader = f
	if isZstdFile(rel) {
		decoder, derr := zstd.NewReader(f,
			zstd.WithDecoderConcurrency(1),
			zstd.WithDecoderLowmem(true),
			zstd.WithDecoderMaxMemory(zstdDecoderMemory),
			zstd.WithDecoderMaxWindow(zstdDecoderWindow),
		)
		if derr != nil {
			return fallbackTimestamps(mtimeNS)
		}
		defer decoder.Close()
		reader = decoder
	}

	acc := newTimestampAccumulator()
	if format == "json" {
		data, err := io.ReadAll(io.LimitReader(reader, jsonDocumentLimit))
		if err != nil {
			return fallbackTimestamps(mtimeNS)
		}
		scanJSONDocument(data, acc)
		return acc.result(mtimeNS)
	}
	scanJSONLines(reader, acc)
	return acc.result(mtimeNS)
}

// scanJSONLines streams JSONL without ever buffering a whole transcript. A
// line is only decoded when it plausibly carries a timestamp field.
func scanJSONLines(reader io.Reader, acc *timestampAccumulator) {
	br := bufio.NewReaderSize(reader, 64*1024)
	line := make([]byte, 0, 8*1024)
	for {
		chunk, err := br.ReadSlice('\n')
		if errors.Is(err, bufio.ErrBufferFull) {
			if len(line) < timestampLineLimit {
				room := timestampLineLimit - len(line)
				if room > len(chunk) {
					room = len(chunk)
				}
				line = append(line, chunk[:room]...)
			}
			continue // skip the rest of an oversized line
		}
		if len(line) < timestampLineLimit {
			room := timestampLineLimit - len(line)
			if room > len(chunk) {
				room = len(chunk)
			}
			line = append(line, chunk[:room]...)
		}
		if len(line) > 0 {
			observeJSONLine(line, acc)
		}
		line = line[:0]
		if err != nil {
			return
		}
	}
}

func observeJSONLine(line []byte, acc *timestampAccumulator) {
	trimmed := bytes.TrimSpace(line)
	if len(trimmed) == 0 || (trimmed[0] != '{' && trimmed[0] != '[') {
		return
	}
	if !hasTimestampField(trimmed) {
		return
	}
	if trimmed[0] == '[' {
		var list []*tsRecord
		if json.Unmarshal(trimmed, &list) == nil {
			for _, rec := range list {
				acc.visit(rec)
			}
		}
		return
	}
	var rec tsRecord
	if json.Unmarshal(trimmed, &rec) == nil {
		acc.visit(&rec)
	}
}

func hasTimestampField(line []byte) bool {
	for _, needle := range [][]byte{
		[]byte(`"timestamp"`), []byte(`"created_at"`), []byte(`"createdAt"`),
		[]byte(`"time"`), []byte(`"ts"`),
	} {
		if bytes.Contains(line, needle) {
			return true
		}
	}
	return false
}

// scanJSONDocument handles wrapper documents ([...] or {messages:[...]}).
func scanJSONDocument(data []byte, acc *timestampAccumulator) {
	trimmed := bytes.TrimSpace(data)
	if len(trimmed) == 0 {
		return
	}
	if trimmed[0] == '[' {
		var list []*tsRecord
		if json.Unmarshal(trimmed, &list) == nil {
			for _, rec := range list {
				acc.visit(rec)
			}
			return
		}
	}
	var wrapper struct {
		Messages     []*tsRecord `json:"messages"`
		Conversation []*tsRecord `json:"conversation"`
		Turns        []*tsRecord `json:"turns"`
		Items        []*tsRecord `json:"items"`
	}
	if json.Unmarshal(trimmed, &wrapper) == nil {
		visited := false
		for _, list := range [][]*tsRecord{wrapper.Messages, wrapper.Conversation, wrapper.Turns, wrapper.Items} {
			for _, rec := range list {
				acc.visit(rec)
				visited = true
			}
		}
		if visited {
			return
		}
	}
	var single tsRecord
	if json.Unmarshal(trimmed, &single) == nil {
		acc.visit(&single)
	}
}
