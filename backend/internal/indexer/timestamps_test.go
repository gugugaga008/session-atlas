package indexer

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/klauspost/compress/zstd"
)

func mustParseMS(t *testing.T, value string) int64 {
	t.Helper()
	ms, ok := parseTimestampString(value)
	if !ok {
		t.Fatalf("parse timestamp %q failed", value)
	}
	return ms
}

func TestScanSessionTimestampsCoversWholeFileAndCrossDayActivity(t *testing.T) {
	dir := t.TempDir()
	body := joinJSONL(
		`{"type":"session","timestamp":"2026-11-01T08:00:00Z","cwd":"E:\\tools\\demo"}`,
		`{"type":"message","message":{"role":"user","content":[{"type":"text","text":"早上的问题"}],"timestamp":"2026-11-03T23:50:00Z"}}`,
		`{"type":"message","message":{"role":"assistant","content":[{"type":"text","text":"深夜回答"}],"timestamp":"2026-11-04T00:10:00Z"}}`,
	)
	p := writeTemp(t, dir, "s.jsonl", body)
	times := scanSessionTimestamps(p, "s.jsonl", "pi", time.Now().UnixNano())

	if times.Fallback {
		t.Fatalf("a JSONL file with timestamps must not use the mtime fallback")
	}
	if got, want := times.CreatedMS, mustParseMS(t, "2026-11-01T08:00:00Z"); got != want {
		t.Errorf("created = %d, want %d", got, want)
	}
	if got, want := times.LastActivityMS, mustParseMS(t, "2026-11-04T00:10:00Z"); got != want {
		t.Errorf("last activity = %d, want %d", got, want)
	}
	if got, want := times.LastMessageMS, mustParseMS(t, "2026-11-04T00:10:00Z"); got != want {
		t.Errorf("last message = %d, want %d", got, want)
	}

	thirdDay := mustParseMS(t, "2026-11-03T00:00:00Z")
	fourthDay := mustParseMS(t, "2026-11-04T00:00:00Z")
	fifthDay := mustParseMS(t, "2026-11-05T00:00:00Z")
	if !activityOverlaps(times.ActivityMinutes, thirdDay, fourthDay) {
		t.Errorf("activity must hit the middle day 11-03 via the 23:50 record")
	}
	if !activityOverlaps(times.ActivityMinutes, fourthDay, fifthDay) {
		t.Errorf("activity must hit 11-04 via the 00:10 record")
	}
	if activityOverlaps(times.ActivityMinutes, mustParseMS(t, "2026-11-02T00:00:00Z"), thirdDay) {
		t.Errorf("activity must not hit empty day 11-02")
	}
}

func TestActivityOverlapIsHalfOpen(t *testing.T) {
	// Bucket for 2026-11-05T23:59:59Z.
	bucket := mustParseMS(t, "2026-11-05T23:59:00Z") / minuteBucketMS
	minutes := []int64{bucket}

	// [from, to) with to == 11-06 00:00:00 includes the 23:59 bucket.
	from := mustParseMS(t, "2026-11-05T00:00:00Z")
	to := mustParseMS(t, "2026-11-06T00:00:00Z")
	if !activityOverlaps(minutes, from, to) {
		t.Errorf("half-open end boundary must include the last minute of the day")
	}
	// The range starting exactly at 11-06 00:00:00 must exclude it.
	if activityOverlaps(minutes, to, mustParseMS(t, "2026-11-07T00:00:00Z")) {
		t.Errorf("half-open start boundary must exclude the previous day's last minute")
	}
	// Unbounded ranges match everything.
	if !activityOverlaps(minutes, 0, 0) {
		t.Errorf("unbounded range must match")
	}
	if activityOverlaps(nil, from, to) {
		t.Errorf("an empty bucket stream must not match a bounded range")
	}
}

func TestScanSessionTimestampsFallsBackToMtime(t *testing.T) {
	dir := t.TempDir()
	p := writeTemp(t, dir, "notes.md", "# 标题\n\n没有任何内部时间戳。\n")
	mtimeNS := mustParseMS(t, "2026-10-09T12:34:56Z") * int64(time.Millisecond)
	times := scanSessionTimestamps(p, "notes.md", "claude", mtimeNS)

	if !times.Fallback {
		t.Fatalf("markdown without timestamps must set TimeFallback")
	}
	want := mtimeNS / int64(time.Millisecond)
	if times.CreatedMS != want || times.LastActivityMS != want || times.LastMessageMS != want {
		t.Errorf("fallback times = %+v, want all %d", times, want)
	}
	if len(times.ActivityMinutes) != 1 || times.ActivityMinutes[0] != want/minuteBucketMS {
		t.Errorf("fallback activity minutes = %v", times.ActivityMinutes)
	}
}

func TestScanSessionTimestampsParsesEpochFormats(t *testing.T) {
	dir := t.TempDir()
	body := joinJSONL(
		`{"type":"session","time":1793577600000}`,
		`{"type":"user/message","time":1793663100,"data":{"content":[{"type":"text","text":"秒级时间戳"}]}}`,
		`{"type":"assistant/message","timestamp":"2026-11-04T00:10:00Z","data":{"content":[{"type":"text","text":"ok"}]}}`,
	)
	p := writeTemp(t, dir, "dsh.jsonl", body)
	times := scanSessionTimestamps(p, "dsh.jsonl", "deepseek-harness", time.Now().UnixNano())
	if times.Fallback {
		t.Fatalf("epoch timestamps must be recognized")
	}
	if times.CreatedMS != 1793577600000 {
		t.Errorf("created = %d, want epoch ms passthrough", times.CreatedMS)
	}
	if times.LastActivityMS != mustParseMS(t, "2026-11-04T00:10:00Z") {
		t.Errorf("last activity = %d", times.LastActivityMS)
	}
	if times.LastMessageMS != mustParseMS(t, "2026-11-04T00:10:00Z") {
		t.Errorf("last message = %d", times.LastMessageMS)
	}
}

func TestScanSessionTimestampsReadsCompressedDSH(t *testing.T) {
	dir := t.TempDir()
	body := joinJSONL(
		`{"type":"session","timestamp":"2026-12-01T01:00:00Z"}`,
		`{"type":"user/message","timestamp":"2026-12-02T09:30:00Z","data":{"content":[{"type":"text","text":"压缩会话"}]}}`,
	)
	p := filepath.Join(dir, "dsh.jsonl.zstd")
	f, err := os.Create(p)
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	encoder, err := zstd.NewWriter(f)
	if err != nil {
		t.Fatalf("zstd writer: %v", err)
	}
	if _, err := encoder.Write([]byte(body)); err != nil {
		t.Fatalf("write zstd: %v", err)
	}
	if err := encoder.Close(); err != nil {
		t.Fatalf("close encoder: %v", err)
	}
	if err := f.Close(); err != nil {
		t.Fatalf("close file: %v", err)
	}

	times := scanSessionTimestamps(p, "dsh.jsonl.zstd", "deepseek-harness", time.Now().UnixNano())
	if times.Fallback {
		t.Fatalf("zstd DSH must be transparently decompressed")
	}
	if times.LastMessageMS != mustParseMS(t, "2026-12-02T09:30:00Z") {
		t.Errorf("compressed last message = %d", times.LastMessageMS)
	}
}

func TestScanSessionTimestampsSkipsOversizedLines(t *testing.T) {
	dir := t.TempDir()
	huge := `{"type":"tool","timestamp":"2026-12-03T00:00:00Z","output":"` +
		strings.Repeat("x", timestampLineLimit+4096) + `"}`
	body := joinJSONL(
		`{"type":"session","timestamp":"2026-12-01T00:00:00Z"}`,
		huge,
		`{"type":"message","message":{"role":"user","timestamp":"2026-12-05T10:00:00Z","content":"tail"}}`,
	)
	p := writeTemp(t, dir, "big.jsonl", body)
	times := scanSessionTimestamps(p, "big.jsonl", "claude", time.Now().UnixNano())
	if times.LastMessageMS != mustParseMS(t, "2026-12-05T10:00:00Z") {
		t.Errorf("scan must survive an oversized line and keep reading: %d", times.LastMessageMS)
	}
}
