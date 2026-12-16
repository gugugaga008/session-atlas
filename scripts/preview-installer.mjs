import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const ui = name => read(`src-tauri/installer/ui/${name}`);

function preview(mode) {
  const settings = {
    version: JSON.parse(read('src-tauri/tauri.conf.json')).version,
    path: 'C:\\Users\\Demo\\AppData\\Local\\SessionAtlas',
    upgrade: mode === 'upgrade', remove: mode === 'remove', zh: true, dark: false,
  };
  const mock = `let failed = ${mode === 'error'};
    window.ipc = {postMessage(command) {
      if (command === 'ready') window.atlas(${JSON.stringify(settings)});
      if (command === 'pick') window.atlas({path:'D:\\\\Apps\\\\SessionAtlas'});
      if (command === 'launch' || command === 'close') location.reload();
      if (!command.startsWith('[')) return;
      const error = failed;
      failed = false;
      [3,22,40,65,82,88,100].forEach((progress,index) => setTimeout(() => {
        if (error && index >= 2) return;
        window.atlas(error && index === 1 ? {error:'locked'} : {progress,done:progress===100});
      }, 440 * index));
    }};`;
  return ui('index.html')
    .replace('{{style}}', () => ui('setup.css')).replace('{{script}}', () => mock + ui('setup.js'));
}

createServer((request, response) => {
  if (request.url === '/brand.png') {
    response.setHeader('Content-Type', 'image/png');
    response.setHeader('Cache-Control', 'no-store');
    return response.end(readFileSync(new URL('../frontend/src/assets/brand-logo.png', import.meta.url)));
  }
  const mode = new URL(request.url, 'http://localhost').searchParams.get('mode');
  response.setHeader('Content-Type', 'text/html; charset=utf-8');
  response.setHeader('Cache-Control', 'no-store');
  if (request.url.startsWith('/frame')) return response.end(preview(mode));
  response.end(`<!doctype html><meta charset="utf-8"><title>SessionAtlas · Installer preview</title>
    <style>body{margin:0;background:#dde4eb;font:14px system-ui;display:grid;place-content:center;min-height:100vh}iframe{border:0;border-radius:10px;box-shadow:0 24px 60px #21354e38}nav{display:flex;justify-content:space-between;margin-bottom:20px;color:#405165}a{color:#0f675f}</style>
    <nav>模拟预览 · 不写入系统 <a href="/">新安装</a><a href="/?mode=upgrade">升级</a><a href="/?mode=remove">卸载</a><a href="/?mode=error">重试</a></nav>
    <iframe width="600" height="460" title="SessionAtlas" src="/frame?mode=${['upgrade','remove','error'].includes(mode) ? mode : 'fresh'}"></iframe>`);
}).listen(1431, '127.0.0.1', () => console.log('http://127.0.0.1:1431'));
