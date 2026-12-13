package indexer

import (
	"context"
	"io"
	"strings"
	"sync"
	"time"

	"sessionatlas/internal/protocol"
)

// BackgroundIndexContext shares an 8 MiB/s source-read budget across metadata
// discovery and full-text backfill. Foreground previews/exports are unaffected.
// The budget is charged before reading, including compressed source bytes.
func BackgroundIndexContext(ctx context.Context) context.Context {
	return context.WithValue(ctx, indexBudgetKey{}, &indexReadBudget{})
}

type indexBudgetKey struct{}
type indexReadBudget struct {
	mu                sync.Mutex
	next              time.Time
	writeNext         time.Time
	pendingWriteBytes int
}
type indexReader struct {
	ctx    context.Context
	reader io.Reader
}

func (r *indexReader) Read(p []byte) (int, error) {
	if err := r.ctx.Err(); err != nil {
		return 0, err
	}
	if budget, ok := r.ctx.Value(indexBudgetKey{}).(*indexReadBudget); ok {
		if len(p) > 64<<10 {
			p = p[:64<<10]
		}
		budget.mu.Lock()
		now := time.Now()
		if budget.next.Before(now) {
			budget.next = now
		}
		delay := time.Until(budget.next)
		budget.next = budget.next.Add(time.Duration(len(p)) * time.Second / (8 << 20))
		budget.mu.Unlock()
		if delay > 0 {
			timer := time.NewTimer(delay)
			defer timer.Stop()
			select {
			case <-r.ctx.Done():
				return 0, r.ctx.Err()
			case <-timer.C:
			}
		}
	}
	return r.reader.Read(p)
}

// Pace large message/FTS writes in small chunks as well as source reads. WAL
// readers remain responsive while the writer yields inside its transaction.
func paceIndexWrites(ctx context.Context, size int) error {
	budget, ok := ctx.Value(indexBudgetKey{}).(*indexReadBudget)
	if !ok {
		return ctx.Err()
	}
	budget.mu.Lock()
	budget.pendingWriteBytes += size
	if budget.pendingWriteBytes < 256<<10 {
		budget.mu.Unlock()
		return ctx.Err()
	}
	now := time.Now()
	if budget.writeNext.Before(now) {
		budget.writeNext = now
	}
	delay := time.Until(budget.writeNext)
	budget.writeNext = budget.writeNext.Add(time.Duration(budget.pendingWriteBytes) * time.Second / (8 << 20))
	budget.pendingWriteBytes = 0
	budget.mu.Unlock()
	if delay <= 0 {
		return ctx.Err()
	}
	timer := time.NewTimer(delay)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}

// MetadataSnapshot hands parsed transcripts directly to the single SQLite
// worker. Bodies remain in memory only, and are released when the sync ends.
// Coalesced refreshes can discard snapshots safely: SQLite reparses only entries
// not supplied by the most recent snapshot and still requiring an update.
type MetadataSnapshot struct {
	index  fileMetadataIndex
	parsed map[string]*ParsedSession
}

func RebuildMetadataSnapshot(ctx context.Context, c protocol.Config, stateDir string, remote []protocol.IndexSource) (*protocol.FileIndexInfo, *MetadataSnapshot, error) {
	info, _, index, parsed, err := buildAndWriteMetadataIndexWithContext(ctx, c, stateDir, remote)
	if err != nil {
		return info, nil, err
	}
	return info, &MetadataSnapshot{index: index, parsed: parsed}, nil
}

func (s *MetadataSnapshot) SyncSQLite(ctx context.Context, c protocol.Config, stateDir string) (int64, []protocol.SessionKey, error) {
	labels := map[string]string{strings.ToLower(c.DeviceID): c.DeviceLabel}
	for _, source := range s.index.Sources {
		labels[strings.ToLower(source.DeviceID)] = source.DeviceLabel
	}
	return syncSQLiteIndexWithContext(ctx, stateDir, s.index.Files, s.parsed, labels)
}
