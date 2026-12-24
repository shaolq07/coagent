# CoAgent 第三方组件声明

Windows 便携包内的 CoAgent 代码采用 [MIT 许可证](LICENSE)。下列组件保留各自的版权和许可条款，版本以该便携包中的记录为准。

| 组件 | 用途 | 许可文本 |
| --- | --- | --- |
| [Node.js](https://github.com/nodejs/node) 及其内置依赖 | 本机运行环境 | [Node.js 许可证及第三方声明](licenses/Node-LICENSE.txt) |
| React、React DOM、Scheduler、Lucide | 桌面界面与通用图标 | [npm 组件许可证](licenses/NPM-LICENSES.txt) |
| [Marked](https://github.com/markedjs/marked) | 解析 Markdown 回复 | [npm 组件许可证](licenses/NPM-LICENSES.txt) |
| PDF.js、Papa Parse、Saxes、xmlchars | 本机预览 PDF、表格和 Office 文档 | [npm 组件与 PDF 字体和解码器许可](licenses/NPM-LICENSES.txt) |
| [IBM Plex Sans](https://github.com/IBM/plex) | Fontsource 提供的拉丁字符字体，保留原始字体文件 | [SIL Open Font License 1.1](licenses/NPM-LICENSES.txt) |
| [Lobe Icons](https://github.com/lobehub/lobe-icons) | Agent 标识 | [LobeHub MIT 许可证](licenses/NPM-LICENSES.txt) |
| MCP TypeScript SDK、Zod 及相关依赖 | 本机工具通信与数据校验 | [npm 组件许可证](licenses/NPM-LICENSES.txt) |
| jsonc-parser、smol-toml、yaml | 读取与更新客户端的 JSONC、TOML 和 YAML 配置 | [npm 组件许可证](licenses/NPM-LICENSES.txt) |

所列产品名称与标识归各自权利人所有，仅用于识别可连接的客户端。CoAgent 是独立开发的工具，与这些平台没有隶属或背书关系。

许可证文件位于解压后的 CoAgent 目录中。构建脚本同时记录前端及服务端打包工具产生的运行时代码所对应的许可信息。
