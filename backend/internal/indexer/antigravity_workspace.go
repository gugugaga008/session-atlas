package indexer

import (
	"encoding/json"
	"net/url"
	"path"
	"strings"
)

// Prefer a declared workspace over a command run in one of its subdirectories.
// Keep the first valid path at each priority across the streaming transcript.
type antigravityWorkspaceSource uint8

const (
	toolFile antigravityWorkspaceSource = iota + 1
	toolDirectory
	toolWorkingDirectory
	commandDirectory
	activeWorkspace
)

func (c *parseContext) considerWorkspace(value string, source antigravityWorkspaceSource) {
	if value == "" || source <= c.workspaceSource {
		return
	}
	dir := antigravityDirectory(value, source == toolFile)
	if dir != "" {
		c.session.Cwd = strings.Clone(dir)
		c.workspaceSource = source
	}
}

// Archived sessions can come from a different OS. Interpret paths lexically,
// without resolving them against the local filesystem.
func antigravityDirectory(value string, file bool) string {
	// Some tool arguments are JSON strings inside the decoded args object.
	if strings.HasPrefix(value, "\"") && strings.Contains(value, `\\`) {
		var decoded string
		if json.Unmarshal([]byte(value), &decoded) == nil {
			value = decoded
		}
	}
	value = strings.Trim(strings.TrimSpace(value), "`\"'[]")
	if strings.ContainsAny(value, "\r\n\x00") {
		return ""
	}
	if len(value) >= 7 && strings.EqualFold(value[:7], "file://") {
		u, err := url.Parse(value)
		if err != nil {
			return ""
		}
		value = u.Path
		if u.Host != "" && !strings.EqualFold(u.Host, "localhost") {
			value = "//" + u.Host + value
		} else if len(value) >= 4 && value[2] == ':' && value[3] == '/' {
			value = value[1:]
		}
	}
	value = strings.TrimRight(value, `/\`)
	slash := strings.ReplaceAll(value, `\`, "/")
	drivePath := len(slash) > 3 && slash[1:3] == ":/" && (slash[0] >= 'A' && slash[0] <= 'Z' || slash[0] >= 'a' && slash[0] <= 'z')
	if !strings.HasPrefix(slash, "/") && !drivePath {
		return ""
	}
	lower := strings.ToLower(slash) + "/"
	if containsAny(lower, "/.system_generated/", "/.gemini/antigravity/", "/antigravity/brain/",
		"/.antigravity/", "/.agents/", "/.codex/", "/.claude/", "/.git/", "/node_modules/") {
		return ""
	}
	if file {
		end := strings.LastIndexByte(slash, '/')
		value, slash = value[:end], slash[:end]
		// For files under a source tree prefer its enclosing repository.
		// A personal ~/src directory can itself contain many repositories.
		if src := strings.LastIndex(slash+"/", "/src/"); src > 0 && !isHomeDirectory(slash[:src]) && !strings.HasSuffix(slash[:src], ":") {
			value, slash = value[:src], slash[:src]
		}
	}
	base := path.Base(slash)
	if base == "." || base == ".." || base == "/" || strings.HasSuffix(base, ":") || isUUIDStem(base) || isHomeDirectory(slash) {
		return ""
	}
	return value
}

// Home directories are default command locations for workspace-less chats.
func isHomeDirectory(slash string) bool {
	parent := strings.ToLower(path.Dir(slash))
	return slash == "/root" || parent == "/home" || parent == "/users" || (len(parent) == len("c:/users") && strings.HasSuffix(parent, ":/users"))
}

func (c *parseContext) addAntigravityContext(content string) {
	c.readWorkspaceLines(content)
	c.addSystem(content)
}

func (c *parseContext) readWorkspaceLines(content string) {
	if c.workspaceSource == activeWorkspace || content == "" {
		return
	}
	var source antigravityWorkspaceSource
	for line := range strings.SplitSeq(content, "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		// Runtime blocks can share a line with the label or its value.
		for strings.HasPrefix(line, "<") {
			_, rest, ok := strings.Cut(line, ">")
			if !ok {
				break
			}
			line = strings.TrimSpace(rest)
		}
		line = strings.TrimLeft(line, "-•* \t")
		label, value, _ := strings.Cut(line, ":")
		label = strings.TrimSpace(label)
		switch {
		case strings.HasSuffix(line, "[URI] -> [CorpusName]:"):
			source = activeWorkspace
			continue
		case strings.EqualFold(label, "Active Workspaces"), strings.EqualFold(label, "Active Workspace"):
			source = activeWorkspace
		case strings.EqualFold(label, "Command Working Directory"), strings.EqualFold(label, "cwd"):
			source = commandDirectory
		default:
			if source == 0 {
				continue
			}
			value = line
		}
		value = strings.TrimLeft(value, "-•* \t")
		if value == "" {
			continue
		}
		value, _, _ = strings.Cut(value, "</")
		value, _, _ = strings.Cut(value, " -> ")
		value, _, _ = strings.Cut(value, " (git ")
		if _, link, ok := strings.Cut(value, "]("); ok && strings.HasPrefix(link, "file://") {
			value = strings.TrimSuffix(link, ")")
		}
		c.considerWorkspace(value, source)
		if c.workspaceSource == activeWorkspace {
			return
		}
		source = 0
	}
}

func (c *parseContext) readToolWorkspace(name string, args map[string]any) {
	consider := func(source antigravityWorkspaceSource, keys ...string) {
		for _, key := range keys {
			if value, ok := args[key].(string); ok {
				c.considerWorkspace(value, source)
			}
		}
	}
	consider(toolWorkingDirectory, "Cwd", "cwd", "working_directory", "workingDirectory", "workspace", "workspace_path")
	consider(toolDirectory, "DirectoryPath", "SearchDirectory", "SearchPath", "directory_path")
	switch strings.ToLower(name) {
	case "list_dir", "list_directory", "find_by_name", "grep_search":
		consider(toolDirectory, "Path", "path", "AbsolutePath")
	case "view_file", "read_file", "write_to_file", "replace_file_content", "multi_replace_file_content", "edit_file", "write_file":
		consider(toolFile, "AbsolutePath", "TargetFile", "file_path", "filePath", "Path", "path")
	}
}
