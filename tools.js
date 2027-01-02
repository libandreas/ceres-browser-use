// MCP Server
'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

const EXTENSION_INSTALL_URL = 'https://chromewebstore.google.com/detail/aihinngjfokcpfnlndlpdhgmibohknaf';

const TOOLS = [
	{
		name: 'read_open_tabs',
		description: 'Read the titles, URLs and tab IDs of tabs currently open in the user browser and identify active tabs. Does not return page contents.',
		inputSchema: {
			type: 'object',
			properties: {},
			required: [],
			additionalProperties: false
		}
	},
	{
		name: 'read_browser_history',
		description: 'List the most recent distinct HTTP and HTTPS pages in browser history, newest first. Returns visit times, titles and URLs. Use only when the user requests browsing history.',
		inputSchema: {
			type: 'object',
			properties: {
				limit: { type: 'integer', minimum: 1, default: 20, description: 'Number of distinct pages to return.' }
			},
			additionalProperties: false
		}
	},
	{
		name: 'read_browser_bookmarks',
		description: 'List the browser bookmark tree in folder order with titles and URLs. Use only when the user requests bookmarks.',
		inputSchema: {
			type: 'object',
			properties: {},
			additionalProperties: false
		}
	},
	{
		name: 'read_url_or_tab_context',
		description: 'Read url / tab content: read semantic Markdown from the specified URL, preferring a matching open browser tab. Use read-open-tabs to discover tab URLs. To search the web, read https://html.duckduckgo.com/html/?q=<URL-encoded query>, then the relevant result URLs. For the second results page set s=30 and dc=31; increase both by 30 for each later page.',
		inputSchema: {
			type: 'object',
			properties: { url: { type: 'string', description: 'Absolute HTTP or HTTPS URL.' } },
			required: ['url'],
			additionalProperties: false
		}
	},
	{
		name: 'read_active_screen',
		description: 'Inspect the visible area of the active tab. Use read-page-controls for actionable references.',
		inputSchema: { type: 'object', properties: {}, additionalProperties: false }
	},
	// MCP-only tool: not a tool in the web application (like apply_browser_changes);
	// the web app injects <current-selection> automatically, so MCP exposes it as a tool.
	{
		name: 'read_current_selection',
		description: 'Read the currently selected text in the active browser tab, including its URL, title, and editable field Reference when applicable. If no text is selected, returns the active page URL and title.',
		inputSchema: { type: 'object', properties: {}, additionalProperties: false }
	},
	{
		name: 'read_links',
		description: 'List absolute links in document order, including accessible frames. Prefer a matching open tab, otherwise fetch HTML without cookies.',
		inputSchema: {
			type: 'object',
			properties: { url: { type: ['string', 'null'], description: 'HTTP or HTTPS URL. Omit or pass null for the active tab.' } },
			additionalProperties: false
		}
	},
	{
		name: 'read_file_sources',
		description: 'List unique likely download, embedded file and media URLs, one per line. Uses page markup, not filename extensions. Reads a matching tab and accessible frames or fetches HTML without cookies. Does not verify links or start downloads. Blob URLs are temporary.',
		inputSchema: {
			type: 'object',
			properties: { url: { type: ['string', 'null'], description: 'HTTP or HTTPS page URL. Omit or pass null for the active tab.' } },
			additionalProperties: false
		}
	},
	{
		name: 'read_image_sources',
		description: 'Read image sources from a URL or the active browser tab, including accessible iframes. Uses a matching open tab, otherwise fetches HTML without cookies or executing scripts. Returns only image URLs, one per line, within the general context limit.',
		inputSchema: {
			type: 'object',
			properties: { url: { type: ['string', 'null'], description: 'Omit or pass null for the active tab.' } },
			additionalProperties: false
		}
	},
	{
		name: 'open_new_tab',
		description: 'Open and activate a new tab. Return its ID and final URL after loading.',
		inputSchema: {
			type: 'object',
			properties: { url: { type: 'string', description: 'Absolute HTTP or HTTPS URL.' } },
			required: ['url'],
			additionalProperties: false
		}
	},
	{
		name: 'scroll_page',
		description: 'Scroll the active page vertically by a percentage of the viewport height. Use 100 for one screen down or -100 for one screen up. Returns the actual movement, scroll position and whether the page is at the top or bottom.',
		inputSchema: {
			type: 'object',
			properties: { percent: { type: 'number', description: 'Nonzero percentage.' } },
			required: ['percent'],
			additionalProperties: false
		}
	},
	{
		name: 'pointer_use',
		description: 'Immediately click a link or control by reference from the latest read-page-controls for this URL. Do not use for proposed field edits.',
		annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
		inputSchema: {
			type: 'object',
			properties: {
				url: { type: 'string', description: 'Exact top-level URL of the tab you inspected.' },
				reference: { type: 'integer', minimum: 1, description: 'Numeric reference from read-page-controls.' }
			},
			required: ['url', 'reference'],
			additionalProperties: false
		}
	},
	{
		name: 'apply_browser_changes',
		description: 'Apply authorized form edits immediately, in order, after read-page-controls. Write replaces the whole field. Select uses exact choice values. Attach sends a local file directly to the page and may start an upload. Pass a path only. Report individual failures and do not retry successful changes.',
		annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
		inputSchema: {
			type: 'object',
			properties: {
				url: { type: 'string', description: 'Exact top-level URL from read-page-controls.' },
				changes: {
					type: 'array',
					minItems: 1,
					items: {
						type: 'object',
						properties: {
							action: { type: 'string', enum: ['write', 'select', 'attach'] },
							reference: { type: 'integer', minimum: 1 },
							text: { type: 'string', description: 'Write only. Complete plain text. An empty string clears the field.' },
							values: { type: 'array', items: { type: 'string' }, uniqueItems: true, description: 'Select only. Exact values from the reading.' },
							path: { type: 'string', minLength: 1, description: 'Attach only. Absolute local file path. One file per change. Never pass file data.' }
						},
						required: ['action', 'reference'],
						additionalProperties: false
					}
				}
			},
			required: ['url', 'changes'],
			additionalProperties: false
		}
	},
	{
		name: 'read_page_controls',
		description: 'Read controls and links in an open tab, including offscreen elements and accessible frames. Returns numbered references, link destinations, editable values, exact choices and visible file inputs. Use the same references for pointer-use and Write, Select or Attach proposals.',
		inputSchema: {
			type: 'object',
			properties: {
				url: {
					type: 'string',
					description: 'Exact URL of the target open tab.'
				}
			},
			required: ['url'],
			additionalProperties: false
		}
	}
];

function listTools() {
	// MCP clients see hyphenated names. The extension keeps the original
	// underscore names, so callTool translates incoming names back.
	return TOOLS.map(tool => ({ ...tool, name: tool.name.replace(/_/g, '-') }));
}

function notConnectedResponse(detail) {
	return {
		content: [
			{
				type: 'text',
				text: `Browser extension is not connected. Open your Chromium browser and make sure the extension is installed and enabled (${EXTENSION_INSTALL_URL}), then retry ${detail}.`
			}
		],
		isError: true
	};
}

const attachmentTypes = {
	'.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.jfif': 'image/jpeg',
	'.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif',
	'.avif': 'image/avif', '.bmp': 'image/bmp', '.svg': 'image/svg+xml',
	'.heic': 'image/heic', '.heif': 'image/heif', '.tif': 'image/tiff', '.tiff': 'image/tiff',
	'.pdf': 'application/pdf', '.txt': 'text/plain', '.csv': 'text/csv',
	'.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
	'.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
};

async function readAttachment(filePath) {
	if (typeof filePath !== 'string' || !filePath.trim() || filePath.includes('\0') || /^data:/i.test(filePath)) {
		throw new Error('Provide a local file path for Attach.');
	}
	if (!path.isAbsolute(filePath)) {
		throw new Error('Attach requires an absolute local file path.');
	}
	const resolved = await fs.realpath(filePath);
	const original = await fs.lstat(resolved);
	if (!original.isFile()) throw new Error('Attach requires a regular file.');
	const handle = await fs.open(resolved, 'r');
	try {
		const info = await handle.stat();
		if (!info.isFile() || original.dev !== info.dev || original.ino !== info.ino) {
			throw new Error('File changed before attachment.');
		}
		// Chrome's 64 MiB limit applies to the whole message, not the original file.
		// Base64 turns 3 bytes into 4 characters. Reserving 4 KiB for metadata
		// leaves just under 48 MiB per file. Send each attachment separately.
		const maxBytes = Math.floor((64 * 1024 * 1024 - 4096) / 4) * 3;
		if (info.size > maxBytes) throw new Error('File exceeds the Chrome message limit after Base64 encoding.');
		const data = await handle.readFile();
		if (data.length !== info.size) throw new Error('File size changed during attachment.');
		const type = attachmentTypes[path.extname(resolved).toLowerCase()] || 'application/octet-stream';
		return {
			name: path.basename(resolved),
			type,
			lastModified: Math.trunc(info.mtimeMs),
			dataUrl: 'data:' + type + ';base64,' + data.toString('base64')
		};
	} finally {
		await handle.close();
	}
}

async function applyBrowserChanges(url, changes, bridge) {
	if (!Array.isArray(changes) || !changes.length) throw new Error('Provide at least one browser change.');
	const context = await bridge.sendCommand('begin_browser_changes', { url });
	if (context?.url !== url || !context.readingId || !Number.isInteger(context.tabId)) {
		throw new Error('Read Page Controls again before applying changes.');
	}
	const results = [];
	for (const [index, change] of changes.entries()) {
		const { action, reference } = change ?? {};
		const item = { index, action, reference };
		try {
			if (!Number.isSafeInteger(reference) || reference < 1) throw new Error('Invalid control reference.');
			const params = { url, context, action, reference };
			if (action === 'write') {
				if (typeof change.text !== 'string') throw new Error('Write requires text.');
				params.text = change.text;
			} else if (action === 'select') {
				if (!Array.isArray(change.values) || change.values.some(value => typeof value !== 'string') ||
					new Set(change.values).size !== change.values.length) throw new Error('Select requires distinct string values.');
				params.values = change.values;
			} else if (action === 'attach') {
				params.file = await readAttachment(change.path);
				item.name = params.file.name;
			} else {
				throw new Error('Expected write, select or attach.');
			}
			const result = await bridge.sendCommand('apply_browser_changes', params);
			// Keep the sidebar's confirmation semantics: a file selection or drop
			// can succeed without the site confirming that the upload finished.
			results.push({ ...item, success: true, message: result });
		} catch (error) {
			results.push({ ...item, success: false, code: error.code, error: error.message });
		}
	}
	const failed = results.filter(result => !result.success).length;
	return {
		isError: failed > 0,
		content: [{ type: 'text', text: JSON.stringify({ completed: results.length - failed, failed, results }) }]
	};
}

async function callTool(name, args, bridge) {
	const publicName = name;
	name = typeof name === 'string' ? name.replace(/-/g, '_') : name;
	if (!TOOLS.some(tool => tool.name === name)) throw new Error(`Unknown tool: ${publicName}`);
	const params = {};
	if (name === 'read_browser_history' && args?.limit !== undefined) {
		if (!Number.isSafeInteger(args.limit) || args.limit < 1) {
			throw new Error('History limit must be a positive integer.');
		}
		params.limit = args.limit;
	}
	if (name === 'scroll_page') {
		if (!Number.isFinite(args?.percent) || args.percent === 0) throw new Error('Provide a nonzero scroll percentage.');
		params.percent = args.percent;
	}
	if (name === 'pointer_use') {
		if (!Number.isSafeInteger(args?.reference) || args.reference < 1) throw new Error('Provide a positive integer reference from read-page-controls.');
		params.reference = args.reference;
	}
	const optionalUrl = name === 'read_links' || name === 'read_image_sources' || name === 'read_file_sources';
	if (['read_page_controls', 'read_url_or_tab_context', 'open_new_tab', 'pointer_use', 'apply_browser_changes'].includes(name) || (optionalUrl && args?.url != null)) {
		const url = typeof args?.url === 'string' ? args.url.trim() : '';
		if (!url) throw new Error('Parameter "url" is required.');
		if (name !== 'read_page_controls' && !['http:', 'https:'].includes(new URL(url).protocol)) {
			throw new Error('Provide an HTTP or HTTPS URL.');
		}
		params.url = name === 'pointer_use' || name === 'apply_browser_changes' ? new URL(url).href : url;
	}
	if (!bridge.isConnected()) return notConnectedResponse(params.url ? `${publicName} for ${params.url}` : publicName);
	if (name === 'apply_browser_changes') return applyBrowserChanges(params.url, args.changes, bridge);
	const result = await bridge.sendCommand(name, params, name === 'open_new_tab' ? 65000 : undefined);
	if (name === 'read_active_screen') {
		const prefix = 'data:image/png;base64,';
		if (!result?.imageDataUrl?.startsWith(prefix) || result.imageDataUrl.length === prefix.length) {
			throw new Error('The browser did not return a PNG screenshot.');
		}
		return {
			content: [
				{ type: 'text', text: `URL: ${result.url}` },
				{ type: 'image', mimeType: 'image/png', data: result.imageDataUrl.slice(prefix.length) }
			]
		};
	}
	return { content: [{ type: 'text', text: typeof result === 'string' ? result : JSON.stringify(result, null, 2) }] };
}

module.exports = { listTools, callTool };
