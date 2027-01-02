# Ceres Assistant

**AI coding assistance with voice input for VS Code, plus browser automation through MCP.**

Ceres Assistant is an AI sidebar for VS Code. Chat with files, refactor code, debug errors, and review Git changes using your preferred AI provider or local model. Below, you will also find **Ceres Browser Use**, an MCP server that connects computer agents and MCP clients to your existing Chrome tabs.

## Edit Code with Voice

Select code and use the sidebar microphone to dictate the change you want. Send the request to your selected model, then review the response and apply or reject any proposed edits.

![Ceres running tools with voice input available in VS Code](https://plugins.jetbrains.com/files/32670/screenshot_4f1d19c7-39d5-473f-8796-035a02703da3)

## Why Ceres?

Ceres keeps code assistance inside your editor:

- Find relevant workspace context or add files, selections, errors, and terminal output yourself.
- Choose hosted providers or local models through OpenAI-compatible APIs.
- Dictate requests with speech-to-text.

## What Ceres Is

Use it when you want help with:

- Explaining selected code
- Refactoring a function or file
- Understanding an error
- Reviewing Git changes
- Inspecting terminal output
- Troubleshooting debugging issues
- Drafting commands
- Working with local or custom AI providers
- Getting controlled suggestions for the active editor

![Ceres explaining PHP code in VS Code](https://plugins.jetbrains.com/files/32670/screenshot_150c9b0d-3adc-4df9-9ef5-fa630d00812b)

## What Ceres Is Not

Ceres does not execute tasks autonomously from start to finish. It uses relevant project context to suggest changes that you can review, apply, or reject in VS Code. Model capabilities and results depend on the provider and model you choose.

## Features

- **AI sidebar inside VS Code**: Chat with AI without leaving the editor.
- **Add selected code or files to chat**: Send only the code selection or file you care about.
- **Active selection context**: Include selected code from the active editor.
- **Auto Context Gathering**: Find relevant project files for your request.
- **Workspace Problems**: Send diagnostics and errors from the VS Code Problems panel.
- **Git worktree review**: Read current staged and unstaged changes.
- **Incoming Git overview**: Inspect incoming commits and diffs before pulling.
- **Git history context**: Review recent commits and repository history.
- **Voice input**: Dictate prompts with speech-to-text inside the Ceres sidebar.
- **OpenRouter, Hugging Face, and other AI connections**: Connect through OpenRouter or Hugging Face, use OpenAI-compatible endpoints, or choose DeepSeek, Ollama, LM Studio, and other compatible providers.
- **File edits**: Review proposed edits and choose whether to apply or reject them.
- **Run commands**: Review and approve AI-generated terminal commands.
- **Place suggestion**: Insert a suggestion into the active editor.
- **Apply Edits [Pro]**: Includes Place Suggestions and Write / Apply Tools.
- **Voice requests**: Describe code changes using the sidebar microphone.

![Ceres code changes with Reject and Apply controls in VS Code](https://plugins.jetbrains.com/files/32670/screenshot_67a13dfd-df8f-42e8-a102-3a833588edee)

## Connect with OpenRouter, Hugging Face or Local Models

Connect through **OpenRouter** or **Hugging Face** to choose hosted models for your development workflow. You can also connect to other supported providers or use local models.

Supported AI providers include:

- OpenRouter
- Hugging Face
- OpenAI / GPT6 series
- Google / Gemini series
- Anthropic / Claude series
- Inception Labs (Mercury)
- DeepSeek
- Ollama
- LM Studio

![Ceres hosted and local model connections](https://plugins.jetbrains.com/files/32670/screenshot_cbebd7e7-a0a8-4f4e-8d54-dd993f7d6e8b)

## Context Control

Ceres can use a code selection, a full file, the current editor context, workspace diagnostics, Git diffs, terminal output, debugging-related code and errors, and URLs, PDFs, images, audio, and other supported inputs. Auto Context Gathering is enabled by default and searches the workspace, reads relevant files, and inspects Git information to gather context for your request, and you can turn it off whenever you prefer to provide context manually.

## Commands

Ceres contributes these VS Code commands:

- **Add File to Ceres**
- **Add Selected Lines to Ceres**
- **Add Problem to Ceres**

You can access them from editor context menus, explorer context menus, editor title actions, code actions, and the command palette.

## Best For

Ceres is a good fit for:

- Developers who want control over AI context
- Teams working on legacy or sensitive codebases
- People using local or lower-cost models
- Developers who want to switch between automatic and manual context gathering
- Anyone who prefers dictating code requests instead of typing

## Known Limits

- Agent tools depend on the capabilities of your selected model and provider.
- Provider usage charges are separate from the Ceres license.
- AI suggestions should be reviewed before you use them.

## Usage

Configure your provider and model in the sidebar, then add a file or selection and type or dictate your request.

Data handling depends on your selected providers and features. Hosted providers receive the content sent to them. Requests to a local Ollama or LM Studio endpoint are processed locally.

---

## Ceres Browser Use MCP Server

Ceres Browser Use connects your MCP client directly to the Ceres Chrome extension, using the Chrome tabs you already have open.

- **Direct MCP-to-extension communication:** Runs inside your existing signed-in Chrome profile, with no separate browser or automation profile.
- **Very fast, with no scripts and no CDP:** Because the MCP server talks directly to the Chrome extension instead of running CUA, Playwright, external scripts, or Chrome remote debugging (CDP), actions run much faster and with no extra setup.
- **Works directly in your tabs:** Read open tabs and page controls, click elements, fill forms, select dropdown options, and attach local files right where you are signed in.

> [!IMPORTANT]
> **Clicks and form changes take effect immediately.** Review the page and files before authorizing them. Some sites upload files as soon as they are selected.

### Connect to Your MCP Client

1. Install and enable **[Ceres Assistant for Chrome](https://chromewebstore.google.com/detail/aihinngjfokcpfnlndlpdhgmibohknaf)** in the Chrome profile you use, and keep Chrome running.
2. Install [Node.js](https://nodejs.org/) on the same computer.
3. In the VS Code or RSCode extension, open **Settings → AI assistants**, select your assistants, choose **Connect selected** and confirm. Use **Refresh** to check registration or **Disconnect** to remove a matching entry. Existing custom configurations are preserved.

For manual setup, clone this repository:

```sh
git clone https://github.com/libandreas/ceres-assistant.git
cd ceres-assistant
```

Register the server in your client:

```sh
# Claude Code
claude mcp add --transport stdio browser-use -- node /path/to/ceres-assistant/launcher.js --mcp

# Codex
codex mcp add browser-use -- node /path/to/ceres-assistant/launcher.js --mcp

# Antigravity
agy plugin install https://github.com/libandreas/ceres-assistant
```

For other clients use `node` with arguments `["/absolute/path/to/launcher.js", "--mcp"]` over stdio. Replace any previous HTTP entry with this command. The launcher shares `127.0.0.1:3210` with the editor and can host the server when the editor is closed. If JetBrains owns this port, close that host before connecting. Check `http://127.0.0.1:3210/health` for the host mode and Chrome connection status.

---

## Bug Reports and Feedback
https://ceres-assistant.com/web/contact.php

## Privacy Policy Page
https://ceres-assistant.com/web/privacy-policy.php
