package indexer

import (
	"testing"

	"sessionatlas/internal/protocol"
)

func int64Ptr(v int64) *int64       { return &v }
func float64Ptr(v float64) *float64 { return &v }

func timeModelIndex() fileMetadataIndex {
	// Four rows whose five time dimensions deliberately disagree:
	//  A: created early, last activity late, last message mid
	//  B: only mtime (fallback), no internal message time
	//  C: cross-day activity buckets
	//  D: no message timestamp at all
	return fileMetadataIndex{
		SchemaVersion: fileIndexSchemaVersion,
		Sources: []protocol.IndexSource{
			{DeviceID: "dev-a", DeviceLabel: "本机", SourceID: "pi-sessions", Agent: "pi", Local: true},
		},
		Files: []fileIndexEntry{
			{
				DeviceID: "dev-a", SourceID: "pi-sessions", Agent: "pi", RelativePath: "a.jsonl",
				Title: "Alpha 构建", Project: "session-atlas", Turns: 8, Size: 4096,
				MtimeNS: 1_700_000_000_000 * 1e6, Local: true, Format: "jsonl",
				HasToolCalls: true, HasThinking: true,
				CreatedMS: 1_690_000_000_000, LastActivityMS: 1_700_000_000_000, LastMessageMS: 1_695_000_000_000,
				ActivityMinutes: []int64{1_690_000_000_000 / minuteBucketMS, 1_695_000_000_000 / minuteBucketMS},
			},
			{
				DeviceID: "dev-a", SourceID: "pi-sessions", Agent: "claude", RelativePath: "b.md",
				Title: "Beta 笔记", Project: "demo-app", Turns: 2, Size: 1024,
				MtimeNS: 1_690_000_000_000 * 1e6, Local: true, Format: "markdown",
				CreatedMS: 1_690_000_000_000, LastActivityMS: 1_690_000_000_000, LastMessageMS: 1_690_000_000_000,
				ActivityMinutes: []int64{1_690_000_000_000 / minuteBucketMS}, TimeFallback: true,
			},
			{
				DeviceID: "dev-a", SourceID: "pi-sessions", Agent: "codex", RelativePath: "c.jsonl",
				Title: "Gamma 跨天", Project: "demo-app", Turns: 20, Size: 8192,
				MtimeNS: 1_700_000_000_000 * 1e6, Local: true, Format: "jsonl",
				CreatedMS: 1_680_000_000_000, LastActivityMS: 1_700_000_000_000, LastMessageMS: 1_700_000_000_000,
				ActivityMinutes: []int64{1_680_000_000_000 / minuteBucketMS, 1_695_000_000_000 / minuteBucketMS, 1_700_000_000_000 / minuteBucketMS},
			},
			{
				DeviceID: "dev-a", SourceID: "pi-sessions", Agent: "antigravity", RelativePath: "d.jsonl",
				Title: "Delta", Project: "", Turns: 0, Size: 512,
				MtimeNS: 1_700_000_000_000 * 1e6, Local: true, Format: "jsonl",
				CreatedMS: 1_699_000_000_000, LastActivityMS: 1_699_500_000_000, LastMessageMS: 0,
				ActivityMinutes: []int64{1_699_500_000_000 / minuteBucketMS},
			},
		},
	}
}

func listTimeModel(t *testing.T, req protocol.SessionListRequest) *protocol.SessionListResult {
	t.Helper()
	dir := writeIndexFixture(t, timeModelIndex())
	return listFixture(t, dir, req)
}

func TestListSessionsFiveTimeDimensions(t *testing.T) {
	// Range covering only 1_699_000_000_000..1_699_600_000_000.
	from, to := int64(1_699_000_000_000), int64(1_699_600_000_000)

	cases := []struct {
		field string
		want  []string
	}{
		{"created", []string{"Delta"}},
		{"last_activity", []string{"Delta"}},
		{"mtime", []string{}},
		{"activity", []string{"Delta"}},
	}
	for _, tc := range cases {
		result := listTimeModel(t, protocol.SessionListRequest{
			TimeField: tc.field, TimeFromMS: int64Ptr(from), TimeToMS: int64Ptr(to),
		})
		if got := titlesOf(result); len(got) != len(tc.want) {
			t.Errorf("%s range titles = %v, want %v", tc.field, got, tc.want)
			continue
		}
		for i := range tc.want {
			if result.Sessions[i].Title != tc.want[i] {
				t.Errorf("%s range titles = %v, want %v", tc.field, titlesOf(result), tc.want)
				break
			}
		}
	}
}

func TestListSessionsActivityHitsMiddleDay(t *testing.T) {
	// Day between created and last activity: only "activity" can hit it.
	from := int64(1_695_000_000_000)
	to := int64(1_695_000_060_000)
	result := listTimeModel(t, protocol.SessionListRequest{
		TimeField: "activity", TimeFromMS: int64Ptr(from), TimeToMS: int64Ptr(to),
	})
	titles := titlesOf(result)
	if len(titles) != 2 || titles[0] != "Alpha 构建" {
		t.Fatalf("activity middle-day titles = %v, want Alpha + Gamma", titles)
	}

	// Same window on last_activity must not match the older buckets.
	result = listTimeModel(t, protocol.SessionListRequest{
		TimeField: "last_activity", TimeFromMS: int64Ptr(from), TimeToMS: int64Ptr(to),
	})
	if len(result.Sessions) != 0 {
		t.Errorf("last_activity middle-day hits = %v, want none", titlesOf(result))
	}
}

func TestListSessionsActivityHalfOpenEnd(t *testing.T) {
	dir := writeIndexFixture(t, timeModelIndex())
	// Bucket of 1_695_000_000_000 is the inclusive start of this range and
	// must be excluded when the range starts one minute later.
	results := listFixture(t, dir, protocol.SessionListRequest{
		TimeField: "activity", TimeFromMS: int64Ptr(1_695_000_000_000 + minuteBucketMS),
		TimeToMS: int64Ptr(1_700_000_000_000 + minuteBucketMS),
	})
	for _, session := range results.Sessions {
		if session.Title == "Beta 笔记" {
			t.Errorf("half-open start must exclude the exact boundary bucket")
		}
	}
}

func TestListSessionsAdvancedConditionsAndOr(t *testing.T) {
	andReq := protocol.SessionListRequest{
		CondLogic: "and",
		Conditions: []protocol.FilterCondition{
			{Field: "project", Op: "eq", Value: "demo-app"},
			{Field: "turns", Op: "gte", NumValue: float64Ptr(5)},
		},
	}
	result := listTimeModel(t, andReq)
	if got := titlesOf(result); len(got) != 1 || got[0] != "Gamma 跨天" {
		t.Errorf("AND conditions = %v, want [Gamma 跨天]", got)
	}

	orReq := protocol.SessionListRequest{
		CondLogic: "or",
		Conditions: []protocol.FilterCondition{
			{Field: "project", Op: "eq", Value: "demo-app"},
			{Field: "turns", Op: "gte", NumValue: float64Ptr(8)},
		},
	}
	result = listTimeModel(t, orReq)
	if got := len(result.Sessions); got != 3 {
		t.Errorf("OR conditions matched %d rows (%v), want 3", got, titlesOf(result))
	}
}

func TestListSessionsConditionFieldMatrix(t *testing.T) {
	cases := []struct {
		name string
		cond protocol.FilterCondition
		want []string
	}{
		{"text contains", protocol.FilterCondition{Field: "title", Op: "contains", Value: "构建"}, []string{"Alpha 构建"}},
		{"text not contains", protocol.FilterCondition{Field: "title", Op: "not_contains", Value: "a"}, []string{}},
		{"text starts", protocol.FilterCondition{Field: "title", Op: "starts_with", Value: "Beta"}, []string{"Beta 笔记"}},
		{"text ends", protocol.FilterCondition{Field: "title", Op: "ends_with", Value: "跨天"}, []string{"Gamma 跨天"}},
		{"text neq", protocol.FilterCondition{Field: "agent", Op: "neq", Value: "pi"}, []string{"Beta 笔记", "Gamma 跨天", "Delta"}},
		{"bool local", protocol.FilterCondition{Field: "local", Op: "eq", Value: "true"}, []string{"Alpha 构建", "Beta 笔记", "Gamma 跨天", "Delta"}},
		{"bool tools", protocol.FilterCondition{Field: "has_tool_calls", Op: "eq", Value: "true"}, []string{"Alpha 构建"}},
		{"bool thinking", protocol.FilterCondition{Field: "has_thinking", Op: "eq", Value: "true"}, []string{"Alpha 构建"}},
		{"number size", protocol.FilterCondition{Field: "size", Op: "gt", NumValue: float64Ptr(2000)}, []string{"Alpha 构建", "Gamma 跨天"}},
		{"number turns eq", protocol.FilterCondition{Field: "turns", Op: "eq", NumValue: float64Ptr(2)}, []string{"Beta 笔记"}},
		{"date before", protocol.FilterCondition{Field: "created", Op: "before", FromMS: int64Ptr(1_690_000_000_000)}, []string{"Gamma 跨天"}},
		{"date after", protocol.FilterCondition{Field: "last_activity", Op: "after", FromMS: int64Ptr(1_699_600_000_000)}, []string{"Alpha 构建", "Gamma 跨天"}},
		{"date empty fallback", protocol.FilterCondition{Field: "created", Op: "empty"}, []string{"Beta 笔记"}},
		// TimeFallback rows are "internally empty" for empty/not_empty.
		{"date not empty", protocol.FilterCondition{Field: "last_message", Op: "not_empty"}, []string{"Alpha 构建", "Gamma 跨天"}},
		{"cwd empty", protocol.FilterCondition{Field: "cwd", Op: "empty"}, []string{"Alpha 构建", "Beta 笔记", "Gamma 跨天", "Delta"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			result := listTimeModel(t, protocol.SessionListRequest{Conditions: []protocol.FilterCondition{tc.cond}})
			got := titlesOf(result)
			if !sameTitleSet(got, tc.want) {
				t.Fatalf("matched %v, want %v", got, tc.want)
			}
		})
	}
}

func TestListSessionsIncompleteConditionDoesNotFilter(t *testing.T) {
	// A half-filled builder row (no value yet) must never hide rows.
	result := listTimeModel(t, protocol.SessionListRequest{
		Conditions: []protocol.FilterCondition{{Field: "title", Op: "contains"}},
	})
	if len(result.Sessions) != 4 {
		t.Errorf("incomplete condition filtered rows: %v", titlesOf(result))
	}
}

func TestListSessionsSortingDirections(t *testing.T) {
	// title asc
	result := listTimeModel(t, protocol.SessionListRequest{Sort: "title", SortDir: "asc"})
	got := titlesOf(result)
	want := []string{"Alpha 构建", "Beta 笔记", "Delta", "Gamma 跨天"}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("title asc = %v, want %v", got, want)
		}
	}
	// size desc is the documented default for size
	result = listTimeModel(t, protocol.SessionListRequest{Sort: "size"})
	if result.Sessions[0].Title != "Gamma 跨天" {
		t.Errorf("size default dir = %v, want Gamma first", titlesOf(result))
	}
	// last_message desc: rows without a message timestamp fall back to their
	// last activity, so the oldest activity (Beta) sorts last.
	result = listTimeModel(t, protocol.SessionListRequest{Sort: "last_message", SortDir: "desc"})
	if result.Sessions[len(result.Sessions)-1].Title != "Beta 笔记" {
		t.Errorf("last_message desc = %v, want Beta last", titlesOf(result))
	}
	// created asc
	result = listTimeModel(t, protocol.SessionListRequest{Sort: "created", SortDir: "asc"})
	if result.Sessions[0].Title != "Gamma 跨天" {
		t.Errorf("created asc = %v", titlesOf(result))
	}
}

func TestKindGuardDropsActivityMinutesFromSummaries(t *testing.T) {
	result := listTimeModel(t, protocol.SessionListRequest{})
	for _, session := range result.Sessions {
		if session.LastActivityMS == 0 {
			t.Errorf("summary %q lost its last_activity_ms", session.Title)
		}
	}
}

func sameTitleSet(got, want []string) bool {
	if len(got) != len(want) {
		return false
	}
	seen := map[string]int{}
	for _, title := range got {
		seen[title]++
	}
	for _, title := range want {
		seen[title]--
		if seen[title] < 0 {
			return false
		}
	}
	return true
}
