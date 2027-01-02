// MCP Server (Chrome extension offscreen bridge client)
'use strict';

(function startMcpBridgeClient() {
	const BRIDGE_BASE_URL = 'http://127.0.0.1:3210/bridge';
	const RETRY_DELAY_MS = 3000;
	const controlReadings = new Map();

	function formatPageControls(data) {
		const sections = [{ data, depth: 0 }];
		const lines = ['The following focusable elements were found on the page.'];
		while (sections.length) {
			const { data: section, depth } = sections.pop();
			if (section.error) {
				lines.push(`${section.url}: ${section.error.name}: ${section.error.message}`);
				continue;
			}
			const indent = '  '.repeat(depth);
			lines.push(`${indent}${section.url}`);
			for (const control of section.controls) {
				lines.push(`${indent}  ${control.id} | ${control.text.replace(/\s+/g, ' ').replace(/\|/g, '¦').trim()} | ${control.type}`);
				if (control.href) lines.push(`${indent}    Destination: ${control.href}`);
				if (control.value !== undefined) lines.push(`${indent}    Current value: ${JSON.stringify(control.value)}`);
				if (control.type === 'File input') lines.push(`${indent}    Attach File preferred target; accept: ${control.accept || 'any'}; multiple: ${!!control.multiple}`);
				if (control.selection) {
					const selection = control.selection;
					lines.push(`${indent}    Choices: ${selection.multiple ? 'multiple allowed; values replace the entire selection' : 'exactly one value'}${selection.required ? '; required' : ''}${selection.readOnly ? '; read-only' : ''}`);
					if (selection.options) {
						for (const option of selection.options) {
							lines.push(`${indent}    Value: ${JSON.stringify(option.value)} | ${option.label.replace(/\s+/g, ' ').trim()}${option.selected ? ' [selected]' : ''}${option.disabled ? ' [disabled]' : ''}`);
						}
						if (selection.state) lines.push(`${indent}    Current state: ${selection.state}`);
					} else {
						lines.push(`${indent}    Format: ${selection.format}; current: ${selection.value}${selection.clearable ? '; empty block clears the value' : ''}`);
						for (const constraint of ['min', 'max', 'step']) {
							if (selection[constraint]) lines.push(`${indent}    ${constraint}: ${selection[constraint]}`);
						}
					}
				}
			}
			for (let index = section.iframes.length - 1; index >= 0; index--) {
				sections.push({ data: section.iframes[index], depth: depth + 1 });
			}
		}
		return lines.join('\n');
	}

	function formatOpenTabs(openTabs) {
		return openTabs.length > 0
			? openTabs.map(tab => `${tab.active ? '[Active] ' : ''}${tab.title}\nTab ID: ${tab.id}\n${tab.url}`).join('\n\n')
			: 'No open HTTP or HTTPS tabs were found.';
	}

	async function fetchPageMarkdown(url, signal) {
		const page = await fetch(url, { credentials: 'omit', signal });
		if (!page.ok) throw new Error(`HTTP ${page.status} ${page.statusText}`);
		const type = page.headers.get('content-type') || '';
		const finalUrl = page.url || url;
		if (isPdfUrl(finalUrl, type)) {
			const pdf = await extractPdfMarkdownFromArrayBuffer(await page.arrayBuffer(), { url: finalUrl, signal });
			return { url: finalUrl, markdownContent: pdf.markdown };
		}
		if (isTabSharedImageUrl(finalUrl, type)) throw createTabSharedImageUrlReadError(finalUrl, type);
		const text = await page.text();
		if (type && !/text\/html|application\/xhtml\+xml/i.test(type)) {
			if (!/^(text\/|application\/(json|xml))/i.test(type)) throw new Error(`Unsupported content type: ${type}`);
			return { url: finalUrl, markdownContent: text };
		}
		const doc = new DOMParser().parseFromString(text, 'text/html');
		doc.querySelectorAll('input, textarea, select, [contenteditable="true"], [contenteditable="plaintext-only"], [role="textbox"]').forEach(element => element.remove());
		const markdown = htmlToSMD.convertElementToMarkdown(doc.documentElement, {
			extractMainContent: true, includeMetaData: false, refifyUrls: false, ignoreLinks: true,
			enableTableColumnTracking: true, websiteDomain: new URL(finalUrl).origin
		});
		return { url: finalUrl, markdownContent: cleanMarkdownContent(markdown) };
	}

	async function formatResult(toolName, response, signal) {
		if (toolName === 'read_page_controls') {
			const { url, readingId } = response.data;
			const text = formatPageControls(response.data);
			controlReadings.set(url, { url, readingId, tabId: response.tabId });
			return text;
		}
		if (toolName === 'read_current_selection') {
			const { url, title, hasActiveSelection, selectedMarkdown, applyTarget } = response.data;
			if (!hasActiveSelection) {
				return `URL: ${url}\nTitle: ${title}\nNo text is currently selected.`;
			}
			const hasApplyTarget = applyTarget?.url === url && Number.isInteger(applyTarget.reference) &&
				applyTarget.reference > 0 && applyTarget.readingId && typeof applyTarget.value === 'string';
			let applyContext = '';
			if (hasApplyTarget) {
				controlReadings.set(applyTarget.url, { url: applyTarget.url, readingId: applyTarget.readingId, tabId: response.tabId });
				applyContext = `\nApply URL: ${applyTarget.url}\nReference: ${applyTarget.reference}\nAction: Write\nCurrent field value: ${JSON.stringify(applyTarget.value)}`;
			}
			return `URL: ${url}\nTitle: ${title}${applyContext}\nSelected Content:\n${selectedMarkdown}`;
		}
		if (toolName === 'read_open_tabs') return formatOpenTabs(response.data);
		if (toolName === 'read_url_or_tab_context') {
			const page = response.fetchUrl ? await fetchPageMarkdown(response.fetchUrl, signal) : response.data;
			if (!page.markdownContent?.trim()) throw new Error('No readable content found on the page.');
			return `**URL:** ${page.url}\n\n${page.markdownContent}`;
		}
		if (toolName === 'read_links' || toolName === 'read_image_sources' || toolName === 'read_file_sources') {
			const { rows, errors } = response.fetchUrl
				? await fetchPageLinksOrImages(toolName, response.fetchUrl, signal)
				: response.data;
			const links = toolName === 'read_file_sources' ? formatFileSources(rows)
				: toolName === 'read_image_sources'
				? [...new Set(rows.map(image => image.url).filter(Boolean))].join('\n') || 'No images found.'
				: rows.join('\n') || 'No links found.';
			return errors.length ? `${links}\n\nErrors reading page content:\n${errors.join('\n')}` : links;
		}
		return response.data;
	}

	async function executeCommand(command) {
		const { requestId, toolName, args } = command;
		try {
			const signal = AbortSignal.timeout(30000);
			let context;
			if (toolName === 'pointer_use' || toolName === 'read_page_controls' || toolName === 'begin_browser_changes') {
				const url = new URL(args.url).href;
				if (toolName !== 'read_page_controls') context = controlReadings.get(url);
				controlReadings.delete(url);
			}
			if (toolName === 'apply_browser_changes') {
				context = args.context;
				delete args.context;
			}
			const response = await chrome.runtime.sendMessage({
				type: 'MCP_BRIDGE_CALL',
				toolName,
				context,
				args
			});
			if (!response?.success) {
				throw new Error(response?.error || `Command ${toolName} failed.`);
			}
			const result = await formatResult(toolName, response, signal);
			// We used to send large results in separate requests and join the pieces
			// on the server to stay under its 1 MiB request limit. We removed that
			// limit, so one request is enough. Node.js reads the body in chunks.
			const receipt = await fetch(`${BRIDGE_BASE_URL}/result`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ requestId, ok: true, result })
			});
			if (!receipt.ok) throw new Error(`MCP result: HTTP ${receipt.status} ${receipt.statusText}`);
		} catch (error) {
			await fetch(`${BRIDGE_BASE_URL}/result`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					requestId,
					ok: false,
					error: error?.message || String(error)
				})
			}).catch(() => {});
		}
	}

	async function pollLoop() {
		while (true) {
			try {
				const response = await fetch(`${BRIDGE_BASE_URL}/poll`, {
					method: 'POST',
					cache: 'no-store'
				});
				if (response.status === 200) {
					const payload = await response.json();
					if (payload?.command?.requestId) {
						void executeCommand(payload.command);
					}
					continue;
				}
				if (response.status === 204) {
					continue;
				}
				await new Promise(resolve => setTimeout(resolve, RETRY_DELAY_MS));
			} catch {
				await new Promise(resolve => setTimeout(resolve, RETRY_DELAY_MS));
			}
		}
	}

	void pollLoop();
})();
