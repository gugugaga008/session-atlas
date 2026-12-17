import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { describe, it, expect } from "vitest";

const uiDir = resolve(dirname(fileURLToPath(import.meta.url)), "../../src-tauri/installer/ui");
const asset = (name: string) => readFileSync(resolve(uiDir, name), "utf8");
const html = asset("index.html").replace("{{style}}", () => asset("setup.css")).replace("{{script}}", () => asset("setup.js"));

describe("offline Windows setup", () => {
  for (const mode of ["fresh", "upgrade", "remove"]) {
    it(`handles ${mode} from configuration through retry and completion`, () => {
      const commands: string[] = [];
      const { window } = new JSDOM(html, {
        runScripts: "dangerously",
        beforeParse(win) { win.ipc = { postMessage: (command: string) => commands.push(command) }; },
      });
      const node = (id: string) => window.document.getElementById(id)!;
      expect(commands).toEqual(["ready"]);
      const path = 'C:\\Apps\\<img src=x>\\SessionAtlas';
      window.atlas({ path, version: "1.2.3", zh: true, dark: true, remove: mode === "remove", upgrade: mode === "upgrade" });
      expect(node("path").textContent).toBe(path);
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
      }
      node("start").click();
      expect(commands.at(-1)).toBe("[true,true]");
      window.atlas({ progress: 40 });
      expect(node("percent").textContent).toBe("40%");
      expect(node("close").hasAttribute("disabled")).toBe(true);
      window.atlas({ error: "locked" });
      expect(node("start").textContent).toBe("Retry");
      node("start").click();
      window.atlas({ done: true, error: null });
      expect(node("launch-choice").hidden).toBe(mode === "remove");
      expect([...window.document.querySelectorAll("button,label")].every(control => !!control.title)).toBe(true);
      node("start").click();
      expect(commands.at(-1)).toBe(mode === "remove" ? "close" : "launch");
      window.close();
    });
  }
});
