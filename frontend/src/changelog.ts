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
  version: "0.5.72",
  features: [
    {
      preview: "brands",
      zh: ["桌面操作更顺手", "深色按钮文字更清晰，窄窗口可拉出导航抽屉。按 ? 查看快捷键。"],
      en: ["Easier desktop navigation", "Buttons are easier to read in dark mode. Open the navigation drawer in narrow windows or press ? to see shortcuts."],
    },
    {
      preview: "scan",
      zh: ["更快定位会话内容", "用 j/k 浏览会话，拖动预览侧边的章节条跳到提问，并排查看代码改动。"],
      en: ["Find your place faster", "Browse sessions with j/k, drag the preview rail to jump to a prompt, and compare code changes side by side."],
    },
    {
      preview: "setup",
      zh: ["概览、同步与设置", "列表筛选不再影响概览中的最近会话。配对二维码可点击放大，设置新增界面缩放滑杆。"],
      en: ["Overview, sync and settings", "Recent sessions in Overview stay visible when you filter the list. Click to enlarge pairing QR codes or use the new zoom slider in Settings."],
    },
  ],
  details: [],
}, {
  version: "0.5.71",
  features: [
    {
      preview: "brands",
      zh: ["柔和深色主题", "可单独增强对比度，预览窗同步外观，Windows 标题栏跟随主题。"],
      en: ["Softer dark theme", "Adjust contrast independently. Previews share your settings, and Windows title bars follow your theme."],
    },
    {
      preview: "scan",
      zh: ["会话列表更宽敞", "悬停展开侧栏，按 Ctrl/Cmd+B 固定。筛选图标显示已选数量。"],
      en: ["More room for sessions", "Hover to expand the sidebar or press Ctrl/Cmd+B to pin it. Filter badges show active counts."],
    },
    {
      preview: "setup",
      zh: ["自选 Windows 安装路径", "首次安装可直接输入目标路径，也可用文件夹选择器。"],
      en: ["Choose your Windows install path", "For a fresh install, type the destination or browse for a folder."],
    },
  ],
  details: [],
}, {
  version: "0.5.7",
  features: [
    { preview: "scan", zh: ["Mira 高密度工作台焕新", "采用 React + shadcn/ui Mira 紧致排版，窄窗、超宽屏自适应，原生标题栏同步深浅主题。"], en: ["Mira high-density workspace", "Built with React and shadcn/ui Mira density: balanced narrow and ultrawide layouts with native titlebar theme sync."] },
    { preview: "brands", zh: ["口径清晰，细节更耐看", "明确区分文件、会话与轮次口径；父级互备支持部分开启态，路径与日志展示更直观。"], en: ["Clearer counts and status", "Distinguish indexed files, browsable sessions and message counts; mixed source switches, cleaner paths and local-time logs."] },
    { preview: "setup", zh: ["交互精准，产物更轻量", "防遮挡延时悬浮提示、高对比无障碍开关、对话大纲作用域收放，前端包体积更精简。"], en: ["Polished controls and slimmer bundle", "Collision-aware tooltips, accessible switches, scoped prompt TOC and a leaner offline bundle."] },
  ],
  details: [
    { zh: "前端全面迁移至 React 19、Tailwind CSS v4 与 shadcn/ui，保留高性能转录内核。", en: "Frontend migrated to React 19, Tailwind CSS v4 and shadcn/ui while keeping the fast transcript kernel." },
    { zh: "修复设置开关视觉状态、浅色标题栏、粘性搜索锚点遮挡与 29 项真机体验细节。", en: "Fixed switch visual states, light titlebars, sticky search scroll offsets and 29 real-device polish items." },
    { zh: "移除转录图标中的服务端渲染依赖，主程序 JS 体积显著瘦身。", en: "Removed server-renderer overhead from transcript icons, shrinking the main JS bundle." },
  ],
}, {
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
