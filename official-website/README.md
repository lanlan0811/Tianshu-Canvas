# Tianshu-Canvas 官网

纯静态站点：`index.html` + `assets/styles.css` + `assets/app.js`，没有构建步骤、没有运行时依赖，也没有外链字体或第三方脚本。

## 本地预览

```bash
cd official-website
python -m http.server 4173
# 打开 http://127.0.0.1:4173/
```

任何静态服务器都可以（Nginx、Caddy、`npx serve` 等）；直接双击 `index.html` 也能看内容，但 `file://` 下部分浏览器会限制复制等 API。

## 目录

```
official-website/
├── index.html            # 首页（全部内容与结构化数据）
├── 404.html              # GitHub Pages 404
├── assets/
│   ├── styles.css        # DSH 风 token + 全部样式
│   ├── app.js            # 原生交互：画布、工作流、Design CI、FAQ 等
│   └── *.png / *.webp    # favicon、touch icon、OG 图
└── tests/
    └── website.e2e.test.mjs  # Puppeteer 验收（结构 / 交互 / 响应式 / 无报错）
```

## 部署（GitHub Pages）

推送到 `main` 后，`.github/workflows/pages.yml` 会把 `official-website/` 作为站点产物发布。

首次启用：

1. 仓库 **Settings → Pages**
2. **Build and deployment → Source** 选择 **GitHub Actions**
3. 再次推送或手动运行 `Deploy official website` 工作流

工作流与 `dsh-lan-canvas` 的官网发布方式一致：先检测 Pages 是否已开启，未开启时在运行摘要里给出警告并跳过发布（不视为失败）；开启后自动上传并部署，部署失败会等待 20 秒重试一次，两次都失败才报错。

GitHub 不允许 `GITHUB_TOKEN` 首次创建 Pages 站点，所以第一次仍需要在 **Settings → Pages** 手动把 Source 选为 **GitHub Actions**；之后推送到 `main` 就会自动发布。

默认地址是 `https://<owner>.github.io/Tianshu-Canvas/`（项目站）。所有资源都使用相对路径，放在子路径下不需要改代码。

绑定自定义域名：在 Pages 设置里填写域名并配置 DNS；如果希望域名随仓库走，可以在本目录添加 `CNAME` 文件。

## 验收

```bash
# 需要仓库根目录已安装 devDependencies（puppeteer-core）与本机 Chrome/Edge
node --test --test-concurrency=1 official-website/tests/website.e2e.test.mjs
```

可用 `TIANSHU_CANVAS_BROWSER` 指定浏览器可执行文件；截图与指标写到仓库根目录的 `.tmp/website-verify/`。

## 改内容时注意

- 颜色、字体、间距、圆角、阴影都走 `--ts-*` 变量；不要引入裸色值。
- 图标是 `index.html` 顶部的 SVG sprite（24 网格、1.6 描边），不用 emoji，也不引外部图标库。
- 文案以 `index.html` 为准；统计数字（风格 / 交互 / CI 检查数）需与插件实际能力保持一致。
- 动效尊重 `prefers-reduced-motion`；交互不依赖外部网络。
