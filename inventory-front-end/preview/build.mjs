import { build } from 'vite'
import react from '@vitejs/plugin-react'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

const destination = process.argv[2]
if (!destination) throw new Error('Pass the absolute output fragment path.')
const root = process.cwd().replaceAll('\\', '/')
const storage = await readFile('preview/storage.ts', 'utf8')
const result = await build({
  configFile: false, root, plugins: [{
    name: 'inline-preview', enforce: 'pre',
    resolveId(id) { if (id === 'invenstory-preview.tsx') return '\0invenstory-preview.tsx' },
    load(id) { if (id === '\0invenstory-preview.tsx') return `import React from 'react'; import {createRoot} from 'react-dom/client'; import App from '${root}/src/Page/Bar/InventoryLayout.tsx'; createRoot(document.getElementById('invenstory-preview')).render(<App />);` },
    transform(code, id) {
      if (id.endsWith('/useDatabase.ts')) return storage.replaceAll("'../src/Page/Bar/inventory'", `'${root}/src/Page/Bar/inventory'`)
      if (id.endsWith('/InventoryLayout.tsx')) {
        return code.replace("import { useState }", "import { useEffect, useState }")
          .replace(/function Icon\([\s\S]*?\nfunction Badge/, `function Icon({ index }: { index: number }) { const names = ['layout-dashboard','layers','clipboard-list','chart-no-axes-column','arrow-left-right','list-checks','settings']; useEffect(() => { window.lucide?.createIcons({attrs:{width:18,height:18}}) }, [index]); return <span aria-hidden="true"><i data-lucide={names[index]} /></span> }\nfunction Badge`)
          .replaceAll('Локално запазване', 'Интерактивен преглед')
          .replaceAll('Локално работно пространство', 'Примерно работно пространство')
          .replaceAll('Данните се запазват в този браузър.', 'Примерни данни за разглеждане.')
          .replaceAll('само в този браузър. Изчистването на неговите данни ще изтрие локалния склад.', 'в този интерактивен преглед, отделно от локалното приложение.')
      }
    },
  }, react()], build: { write: false, minify: true, modulePreload: false, lib: { entry: 'invenstory-preview.tsx', name: 'InvenstoryPreview', formats: ['iife'] }, rollupOptions: { output: { inlineDynamicImports: true } } },
})
const outputs = (Array.isArray(result) ? result : [result]).flatMap(r => r.output)
const script = outputs.find(o => o.type === 'chunk').code
new Function(script)
if (/\b(fetch|XMLHttpRequest|WebSocket)\s*\(/.test(script)) throw new Error('Unexpected network operation in preview')
let css = (await readFile('src/index.css', 'utf8')) + '\n' + outputs.filter(o => o.type === 'asset' && o.fileName.endsWith('.css')).map(o => o.source).join('\n')
// Scope the product styles and adapt its palette to the conversation appearance.
css = css.replaceAll(':root', '&').replace(/\bbody\b/g, '&').replace(/cursor:pointer/g, 'cursor:inherit')
css = css.replace(/#[a-f\d]{3,8}\b/gi, color => {
  let hex = color.slice(1); if (hex.length === 3) hex = hex.split('').map(v => v + v).join('')
  if (hex.length !== 6) return color
  const rgb = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16)); const lum = rgb.reduce((s, n) => s + n, 0) / 3
  const dark = lum > 230 ? '#192920' : lum > 195 ? '#354c3d' : lum > 140 ? '#a5bba9' : lum > 85 ? '#a6c3b0' : '#d7e7dc'
  return `light-dark(${color},${dark})`
}).replace(/\bwhite\b/g, 'light-dark(#fff,#1a2b21)')
css = '#invenstory-preview {\n' + css + '\n' + `
  min-width:0; background:transparent;
  .app-shell{min-height:0;background:light-dark(#f5f7f6,#15221b)}
  .sidebar{position:static;height:auto;min-height:0;width:205px}
  .sidebar-note{margin-top:28px}.sidebar-bottom{margin-top:20px}
  .topbar{position:static;padding-right:100px}
  .primary,.brand-icon{background:light-dark(#247653,#397a55);color:#fff}
  .toast{position:sticky;bottom:12px;max-width:100%;margin:12px}
  .skip-link{display:none}
  main{padding:24px 20px}
  .button,.row-actions button,.nav-item,.text-button,.link-button{min-height:32px}
  .nav-item,.stat-card small,.stat-label,.hint,.status,th,td,.unit,.count-badge,.panel-heading p,.material-cell small,.block,.table-footer,.page-footer,.demo-badge,.eyebrow,.nav-label,.sidebar-note strong,.sidebar-note p,.sidebar-bottom small,.workspace small{font-size:11px}
  .stat-label{flex-wrap:wrap}.panel-heading p{line-height:1.6}
  .nav-item{white-space:normal}.form-actions .button{min-height:40px}
  .workspace strong{font-size:12px}.page-footer{flex-wrap:wrap}.page-footer>span:last-child{width:100%;margin-left:0}
  @media(max-width:650px){.sidebar{position:static;width:100%;height:auto;box-shadow:none}.sidebar.mobile-open{display:flex}.sidebar-bottom,.sidebar-note,.workspace{display:none}.topbar{padding-right:100px}.app-shell{min-width:0}.topbar .demo-badge{display:none}main{padding:20px 12px}.stats{grid-template-columns:1fr 1fr}.form-grid.three{grid-template-columns:1fr}.brand{font-size:21px}}
  @media(pointer:coarse){button,input,select{min-height:44px}input,select,textarea{font-size:16px}}
}`
const template = await readFile('preview/template.html', 'utf8')
const fragment = template.replace('__PREVIEW_CSS__', () => css).replace('__PREVIEW_SCRIPT__', () => script.replaceAll('</script', '<\\/script'))
if (Buffer.byteLength(fragment) > 1000000) throw new Error('Preview exceeds size limit')
await writeFile(resolve(destination), fragment)
console.log(`Inline preview: ${Buffer.byteLength(fragment)} bytes`)
