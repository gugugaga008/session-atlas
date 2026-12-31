import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { fireEvent, within } from "@testing-library/react";
import { JSDOM } from "jsdom";
import { describe, it, expect, onTestFinished } from "vitest";

const uiDir = resolve(dirname(fileURLToPath(import.meta.url)), "../../src-tauri/installer/ui");
const asset = (name: string) => readFileSync(resolve(uiDir, name), "utf8");
const html = asset("index.html").replace("{{style}}", () => asset("setup.css")).replace("{{script}}", () => asset("setup.js"));

function setup(mode = "fresh", path = "C:\\Apps\\SessionAtlas") {
  const commands: string[] = [];
  const { window } = new JSDOM(html, {
    runScripts: "dangerously",
    beforeParse(win) { win.ipc = { postMessage: (command: string) => commands.push(command) }; },
  });
  onTestFinished(() => window.close());
  const node = (id: string) => window.document.getElementById(id)!;
  expect(commands).toEqual(["ready"]);
  window.atlas({ path, version: "1.2.3", zh: true, dark: true, remove: mode === "remove", upgrade: mode === "upgrade" });
  expect(commands.at(-1)).toBe("rendered");
  const input = within(window.document.body).getByRole("textbox", { name: "安装位置" }) as HTMLInputElement;
  const edit = (value: string) => fireEvent.input(input, { target: { value } });
  return { window, node, commands, input, edit };
}

describe("offline Windows setup", () => {
  it("keeps the inline-only policy, local assets and text-safe DOM updates", () => {
    const { window } = setup();
    const csp = window.document.querySelector('meta[http-equiv="Content-Security-Policy"]');
    expect(csp?.getAttribute("content")).toBe("default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'");
    expect(html).not.toMatch(/\.innerHTML\s*=|dangerouslySetInnerHTML|https?:\/\//i);
    expect(window.getComputedStyle(window.document.documentElement).getPropertyValue("--base").trim().toLowerCase()).toBe("#29292f");
  });

  it("debounces typed paths, ignores stale replies and preserves the draft on redraw", async () => {
    const { window, node, commands, input, edit } = setup();
    edit("D:");
    edit("D:\\我的 Apps");
    node("theme").click();
    node("language").click();
    expect(input.value).toBe("D:\\我的 Apps");
    expect(commands).toHaveLength(2);
    await new Promise(resolve => window.setTimeout(resolve, 250));
    expect(commands.slice(2)).toEqual(["set-path:D:\\我的 Apps"]);
    edit("E:\\Tools");
    fireEvent.blur(input);
    expect(commands.at(-1)).toBe("set-path:E:\\Tools");
    window.atlas({ checkedPath: "D:\\我的 Apps", pickError: "protected" });
    expect(node("pick-error").hidden).toBe(true);
    expect(input.value).toBe("E:\\Tools");
    window.atlas({ checkedPath: input.value, pickError: null });
    expect(node("start").hasAttribute("disabled")).toBe(false);
  });

  it("shows localized validation errors and blocks installation until corrected", () => {
    const { window, node, commands, input, edit } = setup();
    edit("");
    fireEvent.blur(input);
    expect(commands.at(-1)).toBe("set-path:");
    window.atlas({ checkedPath: "", pickError: "invalidPath" });
    expect(input.value).toBe("");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(node("pick-error").textContent).toContain("完整的安装路径");
    node("language").click();
    expect(node("pick-error").textContent).toContain("full installation path");
    expect(node("pick-error").textContent).toContain("D:\\Apps\\SessionAtlas");
    node("start").click();
    expect(commands.at(-1)).toBe("set-path:");
    node("pick").click();
    window.atlas({ picking: false });
    expect(input.value).toBe("");
    expect(node("start").hasAttribute("disabled")).toBe(true);
    edit("D:\\Existing");
    fireEvent.blur(input);
    window.atlas({ checkedPath: input.value, pickError: "conflict" });
    expect(node("pick-error").textContent).toContain("already installed");
    expect(node("start").hasAttribute("disabled")).toBe(true);
    edit("D:\\New");
    fireEvent.blur(input);
    window.atlas({ checkedPath: input.value, pickError: null });
    expect(node("pick-error").hidden).toBe(true);
    expect(input.getAttribute("aria-invalid")).toBe("false");
    expect(node("start").hasAttribute("disabled")).toBe(false);
  });

  it("submits the exact current path with the shortcut flags even before debounce or blur", () => {
    const { window, node, commands, input, edit } = setup();
    node("menu").click();
    edit("D:\\Bad ");
    node("start").click();
    expect(JSON.parse(commands.at(-1)!)).toEqual([true, false, "D:\\Bad "]);
    expect(input.readOnly).toBe(true);
    expect(node("progress").hidden).toBe(true);
    window.atlas({ page: "intro", pickError: "protected" });
    expect(input.readOnly).toBe(false);
    expect(input.value).toBe("D:\\Bad ");
    expect(node("pick-error").hidden).toBe(false);
    expect(node("start").hasAttribute("disabled")).toBe(true);
    edit("D:\\Custom & 应用");
    node("start").click();
    expect(JSON.parse(commands.at(-1)!)).toEqual([true, false, "D:\\Custom & 应用"]);
    window.atlas({ checkedPath: "D:\\Bad ", pickError: "protected" });
    window.atlas({ progress: 3 });
    expect(node("progress").hidden).toBe(false);
    window.atlas({ done: true, error: null });
    expect(node("detail").textContent).toBe("D:\\Custom & 应用");
  });

  for (const mode of ["fresh", "upgrade", "remove"]) {
    it(`handles ${mode} from configuration through retry and completion`, () => {
      const path = 'C:\\Apps\\<img src=x>\\SessionAtlas';
      const { window, node, input, edit, commands } = setup(mode, path);
      expect(input.value).toBe(path);
      expect(input.readOnly).toBe(mode !== "fresh");
      expect(node("path").querySelector("img")).toBeNull();
      expect(window.document.querySelectorAll("img")).toHaveLength(1);
      expect(window.document.querySelector(".logo img")?.getAttribute("src")).toBe("/brand.png");
      expect(node("pick").hidden).toBe(mode !== "fresh");
      expect(node("choices").hidden).toBe(mode !== "fresh");
      node("theme").click();
      node("language").click();
      expect(window.document.documentElement.lang).toBe("en");
      expect(window.document.documentElement.classList.contains("dark")).toBe(false);
      if (mode === "remove") expect(node("notice").textContent).toContain("%APPDATA%");
      if (mode === "fresh") {
        node("pick").click();
        expect(commands.at(-1)).toBe("pick");
        window.atlas({ path, pickError: "protected" });
        expect(node("pick-error").hidden).toBe(false);
        expect(node("start").hasAttribute("disabled")).toBe(true);
        node("pick").click();
        window.atlas({ path: "D:\\Apps\\SessionAtlas", pickError: null });
        expect(input.value).toBe("D:\\Apps\\SessionAtlas");
      } else {
        edit("D:\\Other");
        fireEvent.blur(input);
        node("pick").click();
        expect(commands).toEqual(["ready", "rendered"]);
      }
      node("start").click();
      const options = mode === "fresh" ? [true, true, "D:\\Apps\\SessionAtlas"] : [true, true];
      expect(JSON.parse(commands.at(-1)!)).toEqual(options);
      if (mode !== "fresh") expect(input.value).toBe(path);
      window.atlas({ progress: 40 });
      expect(node("percent").textContent).toBe("40%");
      expect(node("close").hasAttribute("disabled")).toBe(true);
      window.atlas({ error: "locked" });
      expect(node("start").textContent).toBe("Retry");
      node("start").click();
      expect(JSON.parse(commands.at(-1)!)).toEqual(options);
      window.atlas({ done: true, error: null });
      expect(node("launch-choice").hidden).toBe(mode === "remove");
      expect([...window.document.querySelectorAll("button,label")].every(control => !!control.title)).toBe(true);
      node("start").click();
      expect(commands.at(-1)).toBe(mode === "remove" ? "close" : "launch");
    });
  }
});
