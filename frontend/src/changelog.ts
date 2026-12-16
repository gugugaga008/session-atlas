export type Feature = {
  preview: "scan" | "brands" | "setup";
  zh: [string, string];
  en: [string, string];
};

export interface Release {
  version: string;
  features: Feature[];
  details: { zh: string; en: string }[];
}

export const releases: Release[] = [{
  version: "0.5.6",
  features: [
    { preview: "scan", zh: ["扫描不停，操作照常", "索引在后台继续。现在可以随时发现新来源、调整外观，文件计数也会自动刷新。"], en: ["Keep working while indexing", "Discover sources or change preferences during a scan. File counts refresh in the background."] },
    { preview: "brands", zh: ["一眼认出你的模型", "用离线品牌图标区分 AI 供应商，深浅主题都清晰。"], en: ["Recognize your providers", "Offline brand icons help you tell providers apart in either theme."] },
    { preview: "setup", zh: ["四步完成初始设置", "选择外观、确认来源与归档位置。随时可从设置重新开始。"], en: ["Get ready in four steps", "Pick a theme, review sources and choose an archive. Revisit setup from Settings anytime."] },
  ],
  details: [
    { zh: "偏好按点击顺序保存；保存失败时恢复原设置并提示。", en: "Preferences save in order and roll back with a notification on failure." },
    { zh: "全新猫头鹰应用与托盘图标，统一 Lucide 线条图标和按钮反馈。", en: "New owl app and tray artwork, Lucide line icons and button feedback." },
    { zh: "全新现代单文件 Windows 安装器，支持原位升级并保留原有设置与归档。", en: "Modern single-file Windows setup upgrades in place and keeps your settings and archive." },
    { zh: "点击侧栏版本号即可回看更新内容。", en: "Click the sidebar version to revisit these notes." },
  ],
}];

const valid = /^v?\d+\.\d+\.\d+$/;

export function compareVersions(left: string, right: string): number {
  if (!valid.test(left) || !valid.test(right)) throw new Error("Invalid version");
  const parts = (version: string) => version.replace(/^v/, "").split(".").map(Number);
  const first = parts(left);
  const second = parts(right);
  for (let index = 0; index < first.length; index++) {
    if (first[index] !== second[index]) return Math.sign(first[index] - second[index]);
  }
  return 0;
}

export function changesSince(previous: string | null, current: string, history = releases): Release[] {
  return history.filter(({ version }) => compareVersions(version, current) <= 0 &&
    (previous ? compareVersions(version, previous) > 0 : compareVersions(version, current) === 0))
    .sort((left, right) => compareVersions(right.version, left.version));
}

export function startupFlow(seen: string | null, current: string, created: string | undefined, completed: boolean) {
  const previous = seen && valid.test(seen) ? seen : null;
  if (previous && compareVersions(previous, current) < 0) return { kind: "news", previous } as const;
  if (!previous && created !== current) return { kind: "news", previous: null } as const;
  if (created === current && !completed && (!previous || compareVersions(previous, current) === 0)) {
    return { kind: "welcome", previous: null } as const;
  }
  return { kind: "none", previous: null } as const;
}
