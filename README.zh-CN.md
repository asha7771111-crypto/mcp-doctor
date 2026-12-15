# 🩺 mcp-doctor

**零运行时依赖的 MCP（Model Context Protocol）配置体检、安全审计与 Token 预算诊断 CLI 工具。**

[English](./README.md) · [简体中文](./README.zh-CN.md)

[![npm version](https://img.shields.io/npm/v/%40asha7771111%2Fmcp-doctor.svg)](https://www.npmjs.com/package/@asha7771111/mcp-doctor)
[![GitHub stars](https://img.shields.io/github/stars/asha7771111-crypto/mcp-doctor.svg?style=social)](https://github.com/asha7771111-crypto/mcp-doctor/stargazers)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-success.svg)](#为什么做-mcp-doctor)

<p align="center">
  <img src="./assets/demo.svg" alt="mcp-doctor 终端体检报告预览" width="820" />
</p>

---

## 为什么做 `mcp-doctor`？

当你把越来越多的 MCP Server 接入 **Claude Desktop、Claude Code、Codex CLI、Cursor、Windsurf、VS Code、Antigravity** 时，通常会遇到两个隐蔽却很痛的问题：

1. **安全与供应链隐患**：配置里硬编码了明文 API Key / Token、`npx -y` 未锁定版本号存在供应链风险、文件系统权限直接放开到 `/` 或 `~`、远程端点使用明文 `http://`。
2. **上下文 Token 膨胀**：每个 MCP Server 都会把完整的 `tools/list` JSON Schema 注入每一轮对话。接上四五个工具集，还没开始提问可能就已经悄悄吃掉 **5,000–15,000+ Token**。

`mcp-doctor` 可以毫秒级扫描你的本机或项目 MCP 配置，给出 **0–100 健康评分**，并支持 `--probe` 实时握手探活、精确统计每个 Server 与最重工具的 Token 占用——全程 **0 运行时依赖**。

---

## 快速开始

```bash
# 立即预览一份完整的示例体检报告
npx @asha7771111/mcp-doctor --demo

# 自动发现并静态体检本机所有常见客户端的 MCP 配置（离线安全，不执行外部命令）
npx @asha7771111/mcp-doctor

# 指定配置文件，并开启实时探活与 Token 占用分析
npx @asha7771111/mcp-doctor --config ./.mcp.json --probe

# 接入 CI 门禁（出现 high/critical 问题时返回退出码 1）
npx @asha7771111/mcp-doctor --config ./.mcp.json --fail-on high --json
```

---

## 内置检查规则

| 规则编号 | 级别 | 检测内容 |
| --- | --- | --- |
| `SEC-001` | Critical / High | 检测 `env`、`headers`、`args` 中的明文密钥、Token 与敏感凭据 |
| `SEC-002` | High | 检测 `npx` / `uvx` / `bunx` / `pnpx` 未锁定版本号的供应链风险 |
| `SEC-003` | High | 检测过宽的文件系统目录（`/`、`~`、`$HOME`）或危险的沙盒绕过参数 |
| `SEC-004` | Medium | 检测非本机的明文 `http://` 远程 MCP 端点 |
| `TOK-001` | Medium | 标记单 Server 工具定义超过 `3,500` 估算 Token 的上下文膨胀问题（`--probe`） |
| `CFG-000` | High | 配置文件 JSON 语法错误 |
| `CFG-001` | Medium | 远程 MCP URL 格式非法 |
| `CFG-002` | Medium | 本地 `command` 可执行文件不存在于 `PATH` 中 |
| `CFG-003` | Low | 多个配置文件中存在同名 MCP Server 冲突 |

---

## 本地开发

```bash
npm install
npm run lint
npm test
```

## 开源协议

[MIT](./LICENSE)
