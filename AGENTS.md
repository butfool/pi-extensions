# AGENTS.md

本仓库是 butfool 的 Pi 插件集合。每个插件是根目录下的独立包，同时各自发布到 npm。

## 目录约定

- 每个插件一个根目录：`pi-<name>/`，各自是独立包，带 `package.json`（`pi.extensions` 声明入口）、`README.md`、`CHANGELOG.md`、`LICENSE`、`tsconfig.json`。
- 插件目录内的规则以该目录自己的 `AGENTS.md` 为准（如 `pi-ipc-consent/AGENTS.md`）。
- 根目录 `package.json` 是私有 workspace 清单（`workspaces: ["pi-*"]`），不发布；依赖与 `package-lock.json` 统一放在仓库根目录，不在插件目录里保留 `package-lock.json`。

## 本地开发与安装

- 本地使用 `~/.pi/agent/settings.json` 的 `packages` 配置本地目录路径（相对 settings 文件，例如 `../../Code/OpenSource/pi-extensions/pi-clone-window`），不使用 `npm:@butcool/pi-*` 安装形式；改代码后 `/reload` 或重启 Pi 即生效。
- 同一个插件不要同时配置 npm 安装和本地目录：Pi 按 npm 包名与本地绝对路径分别识别身份，两者同时存在会被当成两个包加载。
- 根目录执行 `npm install` 安装所有 workspace 依赖；`npm run typecheck`、`npm run test` 遍历所有插件。

## 改动插件时

- 行为变更同步更新该插件的 `README.md`，并在 `CHANGELOG.md` 顶部加版本条目，同时提升 `package.json` 的 `version`。
- 新增插件：在根目录新建 `pi-<name>/` 并配好 `package.json` 的 `pi.extensions`，补 `README.md`、`CHANGELOG.md`、`LICENSE`，并在根 `README.md` 的扩展表中登记。

## 发布

- 推送到 `main` 触发 `.github/workflows/publish.yml`：遍历 `pi-*` workspace，依次执行 typecheck 与 test（无 test 脚本的跳过，`pi-model-picker` 的 TUI 测试不在 CI 运行），版本未发布时执行 `npm publish --workspace <dir> --access public`。
- 发布使用 npm Trusted Publishing（GitHub Actions OIDC，无 `NODE_AUTH_TOKEN`）。每个已发布包在 npmjs.com 的 trusted publisher 必须绑定仓库 `butfool/pi-extensions`、workflow 文件 `publish.yml`；修改 workflow 文件名或迁移仓库后需逐包更新，否则发布返回 401。
- 新插件首次发布前需要先手动发布到 npm 创建包（工作流会跳过尚未出现在 npm 的包），之后才能配置 trusted publisher，再由工作流发布后续版本。
