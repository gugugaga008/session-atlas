const DEFAULT_MAX_LENGTH = 48;

interface PathParts {
  head: string;
  separator: "/" | "\\";
  segments: string[];
}

function splitPath(path: string): PathParts {
  const drive = /^([A-Za-z]:)([\\/])/.exec(path);
  if (drive) {
    const separator = drive[2] as "/" | "\\";
    return {
      head: `${drive[1]}${separator}`,
      separator,
      segments: path.slice(drive[0].length).split(/[\\/]+/).filter(Boolean),
    };
  }

  const network = /^(?:\\\\|\/\/)[^\\/]+[\\/][^\\/]+[\\/]?/.exec(path);
  if (network) {
    const separator = network[0].includes("\\") ? "\\" : "/";
    return {
      head: `${network[0].replace(/[\\/]+$/, "")}${separator}`,
      separator,
      segments: path.slice(network[0].length).split(/[\\/]+/).filter(Boolean),
    };
  }

  if (path.startsWith("/")) {
    return {
      head: "/",
      separator: "/",
      segments: path.slice(1).split(/[\\/]+/).filter(Boolean),
    };
  }

  const separator = path.includes("\\") ? "\\" : "/";
  return {
    head: "",
    separator,
    segments: path.split(/[\\/]+/).filter(Boolean),
  };
}

/**
 * Keeps the beginning of a path (drive/root) and its most useful trailing
 * segments. Display-only: callers should still keep and copy the full value.
 */
export function compactPath(path: string, maxLength = DEFAULT_MAX_LENGTH): string {
  const limit = Number.isFinite(maxLength) ? Math.max(12, Math.floor(maxLength)) : DEFAULT_MAX_LENGTH;
  if (!path || path.length <= limit) return path;

  const { head, separator, segments } = splitPath(path);
  if (!segments.length) return path;

  const hasSeparator = /[\\/]/.test(path);
  const prefix = `${head}…${head || hasSeparator ? separator : ""}`;
  if (prefix.length >= limit) return `…${path.slice(-(limit - 1))}`;

  const last = segments[segments.length - 1];
  if (prefix.length + last.length > limit) {
    return `${prefix}${last.slice(-(limit - prefix.length))}`;
  }

  const tail = [last];
  let length = prefix.length + last.length;
  for (let index = segments.length - 2; index >= 0; index -= 1) {
    const segment = segments[index];
    const nextLength = length + separator.length + segment.length;
    if (nextLength > limit) break;
    tail.unshift(segment);
    length = nextLength;
  }
  return `${prefix}${tail.join(separator)}`;
}
