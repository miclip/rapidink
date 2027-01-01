<script lang="ts">
	import { tick } from 'svelte';
	import { resolve } from '$app/paths';
	import dayjs from 'dayjs';
	import { PDFDocument, PDFName, PDFHexString, PDFString, PDFRef, decodePDFRawStream } from 'pdf-lib';
	import { DEVICES, getDevicesByCategory } from '#lib/devices.ts';
	import { DEFAULT_CONFIG, type RapidInkConfig, type Habit, type Collection, type NavigationLink } from '#lib/config.ts';
	import { parseICalEvents } from '#lib/ical.ts';
	import { getPlannerFilename, getPlannerLabel, getPlannerRange } from '#lib/period.ts';
	import { COUNTRIES, STATES, hasStates, getStatesForCountry } from '#lib/holidays.ts';
	import type { GeneratorProgress } from '#lib/pdf/generator.ts';
	import { extractHandwriting, attachHandwriting, compareConfigs, type HandwritingData, type ConfigDiff } from '#lib/pdf/upgrade.ts';
	import { getDocumentZipInfo, loadDocumentFromZip, createDocumentZip, type DocumentZipInfo } from '#lib/remarkable/index.ts';
	import { migrateDocument, type PageAnchor } from '#lib/remarkable/index.ts';

	let config: RapidInkConfig = { ...DEFAULT_CONFIG };
	let generating = false;
	let progress: GeneratorProgress | null = null;
	let pdfUrl: string | null = null;
	let pdfFilename = '';
	let isSampleMode = true; // Whether the current PDF is a sample

	$: plannerRange = getPlannerRange(config);
	$: plannerLabel = getPlannerLabel(config);
	$: isShortPlanner = config.monthCount < 12;

	// An imported planner moves to the current planning year. Shorter planners keep their own
	// year, since they're about specific months.
	function getImportedYear(imported: Partial<RapidInkConfig>): number {
		const isShort = imported.monthCount && imported.monthCount < 12;
		return isShort && imported.year ? imported.year : DEFAULT_CONFIG.year;
	}
	let userMessage: { type: 'success' | 'warning' | 'error'; text: string } | null = null;

	// Imported template state (for handwriting preservation)
	let importedPdfBytes: Uint8Array | null = null;
	let importedHandwriting: Map<string, HandwritingData> | null = null;
	let importedFilename: string | null = null;
	let importedOriginalConfig: RapidInkConfig | null = null;
	let importedPageCount: number | null = null; // Track original page count for index fallback
	let preserveHandwriting = true; // Toggle for whether to preserve handwriting

	// Device Sync state
	let deviceSyncStep: 'upload' | 'review' | 'configure' | 'complete' = 'upload';
	let deviceSyncZipData: ArrayBuffer | null = null;
	let deviceSyncInfo: DocumentZipInfo | null = null;
	let deviceSyncError: string | null = null;
	let deviceSyncProcessing = false;
	let deviceSyncResultUrl: string | null = null;

	// Reactive: compare imported config with current config
	// JSON.stringify forces Svelte to track all nested property changes
	$: configString = JSON.stringify(config);
	$: configDiff = importedOriginalConfig && configString ? compareConfigs(importedOriginalConfig, config) : null;

	// Track which sections are open
	let openSections: Record<string, boolean> = {
		general: true,
		pages: false,
		navigation: false,
		daily: false,
		habits: false,
		customCodes: false,
		collections: false,
		visual: false,
		deviceSync: false
	};

	// Navigation link groups
	const REFERENCE_NAV_IDS = ['guide', 'index', 'intention', 'goals', 'future-log', 'collections'];
	const CALENDAR_NAV_IDS = ['index', 'monthly', 'habits', 'weekly', 'collections'];

	const einkDevices = getDevicesByCategory('eink');
	const tabletDevices = getDevicesByCategory('tablet');
	const printDevices = getDevicesByCategory('print');

	// Reactive: get available states for selected country
	$: availableStates = hasStates(config.holidays.country)
		? getStatesForCountry(config.holidays.country)
		: {};
	$: showStatesDropdown = Object.keys(availableStates).length > 0;

	// Reset state when country changes
	function handleCountryChange() {
		config.holidays.state = '';
	}

	function toggleSection(section: string) {
		openSections[section] = !openSections[section];
	}

	async function handleGenerate(sample: boolean) {
		isSampleMode = sample;
		generating = true;
		progress = null;
		pdfUrl = null;
		userMessage = null;

		try {
			const { generatePDF } = await import('#lib/pdf/generator.ts');

			// Create config for generation
			let genConfig: RapidInkConfig = { ...config, sampleMonthCount: undefined };

			if (isSampleMode) {
				// Sample mode: generate preview for first month
				// - All front matter (cover, index, guide, intention, goals)
				// - Future log (2 pages)
				// - 1 month of monthly pages (2 pages)
				// - Weekly pages for weeks in first month (~4-5 pages)
				// - 1 month of daily pages (~31 pages)
				// - 1 month of habit tracker (1 page)
				// - All collections (year-long)
				genConfig = {
					...config,
					sampleMonthCount: 1 // Only generate first month
				};
			}

			const pdfBytes = await generatePDF(genConfig, (p) => {
				progress = p;
			}, resolve('/').replace(/\/$/, ''));

			// If we have imported handwriting and preservation is enabled, attach it to the generated PDF
			let finalPdfBytes = pdfBytes;
			if (preserveHandwriting && importedHandwriting && importedHandwriting.size > 0) {
				progress = { phase: 'attach', current: 95, total: 100, message: 'Attaching handwriting...' };

				const newPdf = await PDFDocument.load(pdfBytes);
				const coversSameMonths = !importedOriginalConfig || (
					importedOriginalConfig.startMonth === config.startMonth &&
					importedOriginalConfig.monthCount === config.monthCount
				);
				const attachResult = await attachHandwriting(newPdf, importedHandwriting, {
					// Matching by page position only makes sense between planners covering the same months
					originalPageCount: coversSameMonths ? importedPageCount ?? undefined : undefined
				});
				finalPdfBytes = await newPdf.save();

				if (attachResult.attached > 0) {
					userMessage = {
						type: 'success',
						text: `Handwriting preserved! ${attachResult.attached} annotation streams attached.${attachResult.unmatched.length > 0 ? ` ${attachResult.unmatched.length} pages could not be matched.` : ''}`
					};
				} else if (attachResult.unmatched.length > 0) {
					userMessage = {
						type: 'warning',
						text: `Could not match handwriting to any pages.${isSampleMode ? ' Try generating the full planner first.' : ''}`
					};
				}
			}

			const blob = new Blob([finalPdfBytes as BlobPart], { type: 'application/pdf' });
			pdfUrl = URL.createObjectURL(blob);
			pdfFilename = `${getPlannerFilename(genConfig)}.pdf`;
		} catch (err) {
			console.error('PDF generation failed:', err);
			alert('Failed to generate PDF. Check console for details.');
		} finally {
			generating = false;
		}
	}

	function handleDownload() {
		if (!pdfUrl) return;
		const a = document.createElement('a');
		a.href = pdfUrl;
		a.download = pdfFilename;
		a.click();
	}

	function addHabit() {
		config.habits = [...config.habits, { id: crypto.randomUUID(), name: '' }];
	}

	function removeHabit(id: string) {
		config.habits = config.habits.filter(h => h.id !== id);
	}

	function addCustomCode() {
		config.customCodes = [...(config.customCodes || []), {
			id: crypto.randomUUID(),
			code: '',
			description: '',
			type: 'event',
			schedule: {
				frequency: 'weekly',
				startDate: dayjs().format('YYYY-MM-DD'),
				spanDays: 1
			}
		}];
	}

	function removeCustomCode(id: string) {
		config.customCodes = (config.customCodes || []).filter(c => c.id !== id);
	}

	// Drag and drop for custom codes
	let draggedCodeIndex: number | null = null;

	function handleCodeDragStart(index: number) {
		draggedCodeIndex = index;
	}

	function handleCodeDragOver(e: DragEvent, index: number) {
		e.preventDefault();
		if (draggedCodeIndex === null || draggedCodeIndex === index) return;

		const codes = [...(config.customCodes || [])];
		const draggedItem = codes[draggedCodeIndex];
		codes.splice(draggedCodeIndex, 1);
		codes.splice(index, 0, draggedItem);
		config.customCodes = codes;
		draggedCodeIndex = index;
	}

	function handleCodeDragEnd() {
		draggedCodeIndex = null;
	}

	function addCollection() {
		config.collections = [...config.collections, {
			id: crypto.randomUUID(),
			name: '',
			pages: 2,
			template: 'dotgrid'
		}];
	}

	function removeCollection(id: string) {
		config.collections = config.collections.filter(c => c.id !== id);
	}

	function handleTemplateChange(collection: Collection) {
		// Initialize PDF-specific fields when switching to PDF template
		if (collection.template === 'pdf') {
			collection.pdfNavLinks = collection.pdfNavLinks || ['index'];
			collection.pdfNavPosition = collection.pdfNavPosition || 'top-right';
			collection.pages = 0; // Will be set when PDF is uploaded
		}
	}

	async function handlePdfUpload(event: Event, collection: Collection) {
		const input = event.target as HTMLInputElement;
		if (!input.files?.length) return;

		const file = input.files[0];
		try {
			const arrayBuffer = await file.arrayBuffer();
			const pdfDoc = await PDFDocument.load(arrayBuffer);

			// Convert to base64
			const base64 = btoa(
				new Uint8Array(arrayBuffer).reduce((data, byte) => data + String.fromCharCode(byte), '')
			);

			const pageCount = pdfDoc.getPageCount();
			collection.pdfData = base64;
			collection.pdfFilename = file.name;
			collection.pdfPageCount = pageCount;
			collection.pdfCopies = collection.pdfCopies || 1;
			collection.pages = pageCount * collection.pdfCopies;

			// Auto-fill name from filename if empty
			if (!collection.name) {
				collection.name = file.name.replace(/\.pdf$/i, '').replace(/[-_]/g, ' ');
			}

			// Trigger reactivity
			config.collections = [...config.collections];
		} catch (err) {
			userMessage = { type: 'error', text: 'Failed to load PDF: ' + (err as Error).message };
		}
	}

	function clearPdfData(collection: Collection) {
		collection.pdfData = undefined;
		collection.pdfFilename = undefined;
		collection.pdfPageCount = undefined;
		collection.pdfCopies = undefined;
		collection.pages = 0;
		config.collections = [...config.collections];
	}

	function updatePdfCopies(collection: Collection, copies: number) {
		collection.pdfCopies = copies;
		collection.pages = (collection.pdfPageCount || 1) * copies;
		config.collections = [...config.collections];
	}

	function togglePdfNavLink(collection: Collection, linkId: string, checked: boolean) {
		if (!collection.pdfNavLinks) collection.pdfNavLinks = [];
		if (checked && !collection.pdfNavLinks.includes(linkId)) {
			collection.pdfNavLinks = [...collection.pdfNavLinks, linkId];
		} else if (!checked) {
			collection.pdfNavLinks = collection.pdfNavLinks.filter(l => l !== linkId);
		}
		config.collections = [...config.collections];
	}

	/**
	 * Extract embedded RapidInk config from a PDF document
	 */
	async function extractConfigFromPdf(pdfDoc: typeof PDFDocument extends new (...args: unknown[]) => infer R ? R : never): Promise<RapidInkConfig | null> {
		try {
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			const rawAttachments = pdfDoc.catalog.lookup(PDFName.of('Names')) as any;
			if (!rawAttachments) return null;

			const embeddedFiles = rawAttachments.lookup(PDFName.of('EmbeddedFiles'));
			if (!embeddedFiles) return null;

			const namesArray = embeddedFiles.lookup(PDFName.of('Names'));
			if (!namesArray || !namesArray.asArray) return null;

			const arr = namesArray.asArray();
			for (let i = 0; i < arr.length; i += 2) {
				const nameObj = arr[i];
				let filename = '';
				if (nameObj instanceof PDFHexString) {
					filename = nameObj.decodeText();
				} else if (nameObj instanceof PDFString) {
					filename = nameObj.decodeText();
				} else if (nameObj.toString) {
					filename = nameObj.toString();
				}

				if (filename.includes('rapidink-config.json')) {
					// eslint-disable-next-line @typescript-eslint/no-explicit-any
					let fileSpec = arr[i + 1] as any;
					if (fileSpec instanceof PDFRef) {
						fileSpec = pdfDoc.context.lookup(fileSpec);
					}
					const efDict = fileSpec.lookup(PDFName.of('EF'));
					// eslint-disable-next-line @typescript-eslint/no-explicit-any
					let stream = efDict.lookup(PDFName.of('F')) as any;
					if (stream instanceof PDFRef) {
						stream = pdfDoc.context.lookup(stream);
					}
					const decoded = decodePDFRawStream(stream);
					const text = new TextDecoder().decode(decoded.decode());
					return JSON.parse(text);
				}
			}
		} catch (e) {
			console.warn('Failed to extract config from PDF:', e);
		}
		return null;
	}

	async function handleImportConfig(event: Event) {
		const input = event.target as HTMLInputElement;
		if (!input.files?.length) return;
		userMessage = null;

		// Clear any previous imported template data
		importedPdfBytes = null;
		importedHandwriting = null;
		importedFilename = null;
		importedOriginalConfig = null;
		importedPageCount = null;
		preserveHandwriting = true;

		const file = input.files[0];
		if (file.type === 'application/pdf' || file.name.endsWith('.pdf')) {
			try {
				const arrayBuffer = await file.arrayBuffer();
				const pdfDoc = await PDFDocument.load(arrayBuffer, { ignoreEncryption: true });
				let configFound = false;

				// Try to find the embedded config attachment
				// eslint-disable-next-line @typescript-eslint/no-explicit-any
				const rawAttachments = pdfDoc.catalog.lookup(PDFName.of('Names')) as any;
				if (rawAttachments) {
					const embeddedFiles = rawAttachments.lookup(PDFName.of('EmbeddedFiles'));
					if (embeddedFiles) {
						const namesArray = embeddedFiles.lookup(PDFName.of('Names'));
						if (namesArray && namesArray.asArray) {
							const arr = namesArray.asArray();
							for (let i = 0; i < arr.length; i += 2) {
								const nameObj = arr[i];
								// Decode the filename - it may be PDFHexString or PDFString
								let filename = '';
								if (nameObj instanceof PDFHexString) {
									filename = nameObj.decodeText();
								} else if (nameObj instanceof PDFString) {
									filename = nameObj.decodeText();
								} else if (nameObj.toString) {
									filename = nameObj.toString();
								}
								if (filename.includes('rapidink-config.json')) {
									// Dereference PDFRef if needed
									// eslint-disable-next-line @typescript-eslint/no-explicit-any
									let fileSpec = arr[i + 1] as any;
									if (fileSpec instanceof PDFRef) {
										fileSpec = pdfDoc.context.lookup(fileSpec);
									}
									const efDict = fileSpec.lookup(PDFName.of('EF'));
									// eslint-disable-next-line @typescript-eslint/no-explicit-any
									let stream = efDict.lookup(PDFName.of('F')) as any;
									if (stream instanceof PDFRef) {
										stream = pdfDoc.context.lookup(stream);
									}
									// Decode the stream (handles FlateDecode compression)
									const decoded = decodePDFRawStream(stream);
									const text = new TextDecoder().decode(decoded.decode());
									const imported = JSON.parse(text);
									// Store original config for comparison (deep clone arrays to prevent mutation)
									importedOriginalConfig = {
										...DEFAULT_CONFIG,
										...imported,
										holidays: { ...DEFAULT_CONFIG.holidays, ...imported.holidays },
										// Deep clone arrays so edits to config don't affect the original
										habits: (imported.habits || DEFAULT_CONFIG.habits).map((h: { id: string; name: string }) => ({ ...h })),
										collections: (imported.collections || DEFAULT_CONFIG.collections).map((c: { id: string; name: string; pages: number; template?: string }) => ({ ...c }))
									};
									// Update year based on current month (next year only after September)
									config = {
										...DEFAULT_CONFIG,
										...imported,
										holidays: { ...DEFAULT_CONFIG.holidays, ...imported.holidays },
										year: getImportedYear(imported),
										sampleMonthCount: undefined
									};
									configFound = true;
									break;
								}
							}
						}
					}
				}

				// Extract handwriting from the PDF
				const handwriting = await extractHandwriting(pdfDoc);
				const hasHandwriting = handwriting.size > 0;

				if (hasHandwriting) {
					// Store the PDF bytes and handwriting for later use during generation
					importedPdfBytes = new Uint8Array(arrayBuffer);
					importedHandwriting = handwriting;
					importedFilename = file.name;
					importedPageCount = pdfDoc.getPageCount(); // Store for index fallback comparison
				}

				await tick();

				// Build appropriate message
				if (configFound && hasHandwriting) {
					userMessage = {
						type: 'success',
						text: `Config imported! Found handwriting on ${handwriting.size} pages. Generate to preserve your notes.`
					};
				} else if (configFound) {
					userMessage = { type: 'success', text: `Config imported! Planner set to ${plannerLabel}` };
				} else if (hasHandwriting) {
					userMessage = {
						type: 'warning',
						text: `No RapidInk config found, but detected handwriting on ${handwriting.size} pages. Handwriting will be preserved on matching pages.`
					};
				} else {
					userMessage = { type: 'warning', text: 'No config or handwriting found in PDF. This PDF may not have been generated by RapidInk.' };
				}

			} catch (err) {
				console.error('PDF import error:', err);
				userMessage = { type: 'error', text: 'Could not process PDF: ' + (err as Error).message };
			}
		} else if (file.type === 'application/json' || file.name.endsWith('.json')) {
			const text = await file.text();
			try {
				const imported = JSON.parse(text);
				config = { ...DEFAULT_CONFIG, ...imported, sampleMonthCount: undefined };
				await tick();
				userMessage = { type: 'success', text: 'Config imported from JSON' };
			} catch {
				userMessage = { type: 'error', text: 'Invalid config file' };
			}
		}
		// Reset the input so the same file can be imported again
		input.value = '';
	}

	function handleExportConfig() {
		const json = JSON.stringify(config, null, 2);
		const blob = new Blob([json], { type: 'application/json' });
		const url = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = url;
		a.download = 'rapidink-config.json';
		a.click();
		URL.revokeObjectURL(url);
	}

	async function handleImportICal(event: Event) {
		const input = event.target as HTMLInputElement;
		if (!input.files?.length) return;

		const files = Array.from(input.files);
		input.value = '';

		// Cover the planner year and the next, so changing the year by one doesn't need a re-import
		const range = { from: `${config.year}-01-01`, to: `${config.year + 1}-12-31` };

		// Skip events that are already there, so importing again only adds what's missing
		const seen = new Set(config.events.map((e) => `${e.date}|${e.title}`));
		const added: typeof config.events = [];
		const failed: string[] = [];
		for (const file of files) {
			try {
				for (const event of parseICalEvents(await file.text(), range)) {
					const key = `${event.date}|${event.title}`;
					if (seen.has(key)) continue;
					seen.add(key);
					added.push(event);
				}
			} catch (error) {
				console.error(`Failed to parse calendar ${file.name}:`, error);
				failed.push(file.name);
			}
		}
		config.events = [...config.events, ...added];

		const messages: string[] = [];
		if (failed.length < files.length) {
			const source = files.length > 1 ? ` from ${files.length - failed.length} calendars` : '';
			messages.push(`Imported ${added.length} event days${source} for ${config.year}-${config.year + 1}`);
		}
		if (failed.length > 0) {
			messages.push(`Could not read: ${failed.join(', ')}`);
		}
		alert(messages.join('\n\n'));
	}

	// Clear imported template data
	function clearImportedTemplate() {
		importedPdfBytes = null;
		importedHandwriting = null;
		importedFilename = null;
		importedOriginalConfig = null;
		importedPageCount = null;
		preserveHandwriting = true;
		userMessage = null;
	}

	// Device Sync handlers
	async function handleDeviceSyncUpload(event: Event) {
		const input = event.target as HTMLInputElement;
		if (!input.files?.length) return;

		const file = input.files[0];
		deviceSyncError = null;

		try {
			const arrayBuffer = await file.arrayBuffer();
			const info = await getDocumentZipInfo(arrayBuffer);

			deviceSyncZipData = arrayBuffer;
			deviceSyncInfo = info;

			// Try to extract config from the embedded PDF
			const doc = await loadDocumentFromZip(arrayBuffer);
			if (doc.originalPdf) {
				try {
					const pdfDoc = await PDFDocument.load(doc.originalPdf, { ignoreEncryption: true });
					const extractedConfig = await extractConfigFromPdf(pdfDoc);
					if (extractedConfig) {
						// Apply extracted config, keeping current year logic
						config = {
							...DEFAULT_CONFIG,
							...extractedConfig,
							holidays: { ...DEFAULT_CONFIG.holidays, ...extractedConfig.holidays },
							year: getImportedYear(extractedConfig),
							sampleMonthCount: undefined
						};
						userMessage = {
							type: 'success',
							text: `Loaded configuration from "${info.visibleName}"`
						};
					}
				} catch (e) {
					console.warn('Failed to extract config from PDF:', e);
				}
			}

			deviceSyncStep = 'review';
		} catch (err) {
			deviceSyncError = 'Failed to read ZIP: ' + (err as Error).message;
		}

		input.value = '';
	}

	function deviceSyncBack() {
		if (deviceSyncStep === 'review') {
			deviceSyncStep = 'upload';
			deviceSyncZipData = null;
			deviceSyncInfo = null;
		} else if (deviceSyncStep === 'configure') {
			deviceSyncStep = 'review';
		} else if (deviceSyncStep === 'complete') {
			deviceSyncStep = 'configure';
		}
	}

	function deviceSyncNext() {
		if (deviceSyncStep === 'review') {
			deviceSyncStep = 'configure';
		}
	}

	async function handleDeviceSyncGenerate() {
		if (!deviceSyncZipData || !deviceSyncInfo) return;

		deviceSyncProcessing = true;
		deviceSyncError = null;

		try {
			// Load the document from ZIP
			const doc = await loadDocumentFromZip(deviceSyncZipData);

			// Generate the new PDF template
			const { generatePDF, extractPageAnchors, reconstructAnchorsFromConfig } = await import('#lib/pdf/generator.ts');
			const pdfBytes = await generatePDF(config, (p) => {
				progress = p;
			});
			progress = null;

			// Extract anchors from new PDF
			const newPdfDoc = await PDFDocument.load(pdfBytes);
			const newAnchors = extractPageAnchors(newPdfDoc);

			// Extract anchors from old PDF if it exists
			let oldAnchors: PageAnchor[] = [];
			if (doc.originalPdf) {
				const oldPdfDoc = await PDFDocument.load(doc.originalPdf);
				oldAnchors = extractPageAnchors(oldPdfDoc);

				// Fallback: if no embedded anchors, try to reconstruct from embedded config
				if (oldAnchors.length === 0) {
					const oldConfig = await extractConfigFromPdf(oldPdfDoc);
					if (oldConfig) {
						console.log('No embedded anchors found, reconstructing from config...');
						oldAnchors = reconstructAnchorsFromConfig(oldConfig);
						console.log(`Reconstructed ${oldAnchors.length} anchors from embedded config`);
					} else {
						// Final fallback: use current config (assumes old PDF was generated with same settings)
						console.log('No embedded config found, using current config to reconstruct anchors...');
						oldAnchors = reconstructAnchorsFromConfig(config);
						console.log(`Reconstructed ${oldAnchors.length} anchors from current config`);
					}
				}
			}

			// Use raw .rm bytes directly from the loaded document
			const oldRmFiles = doc.rawPages;

			// Migrate the document
			const result = migrateDocument({
				oldContent: doc.content,
				oldRmFiles,
				oldAnchors,
				newAnchors,
				newPageCount: newPdfDoc.getPageCount(),
				newPdf: pdfBytes,
				visibleName: deviceSyncInfo.visibleName + ' (' + new Date().toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ')',
			});

			// Create the output ZIP with a completely fresh UUID
			const outputZip = await createDocumentZip(
				crypto.randomUUID().replace(/-/g, ''), // Fresh UUID to avoid conflicts with old documents
				result.metadata,
				result.content,
				result.rmFiles,
				result.pdf
			);

			// Create download URL
			if (deviceSyncResultUrl) {
				URL.revokeObjectURL(deviceSyncResultUrl);
			}
			deviceSyncResultUrl = URL.createObjectURL(outputZip);

			deviceSyncStep = 'complete';

			const { pagesWithStrokes, addedPages, addedPagesWithStrokes, unmatchedPagesWithStrokes } = result.summary;
			let text = `Migrated ${pagesWithStrokes + addedPagesWithStrokes} pages with handwriting.`;
			if (addedPages > 0) {
				text += ` Kept ${addedPages} pages you added on the device (${addedPagesWithStrokes} with handwriting).`;
			}
			if (unmatchedPagesWithStrokes > 0) {
				text += ` ${unmatchedPagesWithStrokes} pages with handwriting were NOT migrated because the new template has no matching page. Check that the year and enabled sections match your old planner, and keep your original document.`;
			}
			userMessage = { type: unmatchedPagesWithStrokes > 0 ? 'warning' : 'success', text };
		} catch (err) {
			console.error('Device sync error:', err);
			deviceSyncError = 'Migration failed: ' + (err as Error).message;
		} finally {
			deviceSyncProcessing = false;
		}
	}

	function resetDeviceSync() {
		deviceSyncStep = 'upload';
		deviceSyncZipData = null;
		deviceSyncInfo = null;
		deviceSyncError = null;
		deviceSyncProcessing = false;
		if (deviceSyncResultUrl) {
			URL.revokeObjectURL(deviceSyncResultUrl);
			deviceSyncResultUrl = null;
		}
	}
</script>

<div class="grid">
	<!-- Configuration Panel -->
	<div class="config-panel">
		<div class="page-header">
			<h1>RapidInk</h1>
			<a href="{resolve('/docs')}" class="docs-link">Documentation</a>
		</div>
		<div class="accordion">
			<!-- General Settings -->
			<div class="accordion-item">
				<button class="accordion-header" on:click={() => toggleSection('general')}>
					<span>General Settings</span>
					<span>{openSections.general ? '-' : '+'}</span>
				</button>
				<div class="accordion-content" class:open={openSections.general}>
					<div class="form-group">
						<label class="form-label" for="device-select">Device</label>
						<select id="device-select" bind:value={config.device}>
							<optgroup label="Digital Note-Taking Devices">
								{#each einkDevices as [id, device]}
									<option value={id}>{device.name}</option>
								{/each}
							</optgroup>
							<optgroup label="iPad / Tablet Apps">
								{#each tabletDevices as [id, device]}
									<option value={id}>{device.name}</option>
								{/each}
							</optgroup>
							<optgroup label="Print">
								{#each printDevices as [id, device]}
									<option value={id}>{device.name}</option>
								{/each}
							</optgroup>
						</select>
						<p class="form-hint">{DEVICES[config.device]?.description}</p>
					</div>

					{#if config.device === 'custom'}
						<div class="row">
							<div class="col form-group">
								<label class="form-label" for="custom-width">Width (px)</label>
								<input id="custom-width" type="number" bind:value={config.customWidth} />
							</div>
							<div class="col form-group">
								<label class="form-label" for="custom-height">Height (px)</label>
								<input id="custom-height" type="number" bind:value={config.customHeight} />
							</div>
							<div class="col form-group">
								<label class="form-label" for="custom-dpi">DPI</label>
								<input id="custom-dpi" type="number" bind:value={config.customDpi} />
							</div>
						</div>
					{/if}

					<div class="row">
						<div class="col form-group">
							<label class="form-label" for="year-input">Year</label>
							<input id="year-input" type="number" bind:value={config.year} min="2024" max="2030" />
						</div>
						<div class="col form-group">
							<label class="form-label" for="start-month">Start Month</label>
							<select id="start-month" bind:value={config.startMonth}>
								<option value={0}>January</option>
								<option value={1}>February</option>
								<option value={2}>March</option>
								<option value={3}>April</option>
								<option value={4}>May</option>
								<option value={5}>June</option>
								<option value={6}>July</option>
								<option value={7}>August</option>
								<option value={8}>September</option>
								<option value={9}>October</option>
								<option value={10}>November</option>
								<option value={11}>December</option>
							</select>
						</div>
						<div class="col form-group">
							<label class="form-label" for="month-count">Length</label>
							<select id="month-count" bind:value={config.monthCount}>
								<option value={12}>Full year</option>
								<option value={3}>3 months</option>
								<option value={1}>1 month</option>
							</select>
						</div>
						<div class="col form-group">
							<label class="form-label" for="week-start">Week Start</label>
							<select id="week-start" bind:value={config.weekStart}>
								<option value="monday">Monday</option>
								<option value="sunday">Sunday</option>
							</select>
						</div>
					</div>
					{#if (config.startMonth > 0 || isShortPlanner) && plannerRange.start.isValid()}
						<p class="form-hint">
							Covers {plannerRange.start.format('MMMM YYYY')}{#if config.monthCount > 1}{' '}to {plannerRange.end.format('MMMM YYYY')}{/if}
						</p>
					{/if}
					{#if isShortPlanner}
						<label class="checkbox-label">
							<input id="year-round-pages" type="checkbox" bind:checked={config.includeYearRoundPages} />
							Include year-round pages
						</label>
						<p class="form-hint">
							Cover, guide, intention, goals, future log, collections and notes. Turn off to keep them in one
							planner instead of repeating them in each. Links only work within a single PDF.
						</p>
					{/if}

					<div class="row">
						<div class="col form-group">
							<label class="form-label" for="orientation">Orientation</label>
							<select id="orientation" bind:value={config.orientation}>
								<option value="portrait">Portrait</option>
								<option value="landscape">Landscape</option>
							</select>
						</div>
						<div class="col form-group">
							<label class="form-label" for="toolbarPosition">Toolbar Position</label>
							<select id="toolbarPosition" bind:value={config.toolbarPosition}>
								<option value="none">None</option>
								<option value="left">Left</option>
								<option value="right">Right</option>
								<option value="top">Top</option>
								<option value="bottom">Bottom</option>
							</select>
						</div>
					</div>

					<div class="form-group">
						<label class="form-label" for="date-format">Date Format</label>
						<select id="date-format" bind:value={config.dateFormat}>
							<option value="long">January 15</option>
							<option value="medium">Jan 15</option>
							<option value="short">1/15</option>
							<option value="numeric">15</option>
							<option value="long-intl">15 January</option>
							<option value="medium-intl">15 Jan</option>
							<option value="short-intl">15/1</option>
						</select>
					</div>

					<hr style="margin: 1rem 0; border-color: var(--border-color);" />

					<div class="form-group">
						<label class="form-check">
							<input type="checkbox" bind:checked={config.holidays.enabled} />
							<span>Show public holidays</span>
						</label>
					</div>

					{#if config.holidays.enabled}
						<div class="row">
							<div class="col form-group">
								<label class="form-label" for="holiday-country">Country</label>
								<select id="holiday-country" bind:value={config.holidays.country} on:change={handleCountryChange}>
									{#each Object.entries(COUNTRIES) as [code, name]}
										<option value={code}>{name}</option>
									{/each}
								</select>
							</div>
							{#if showStatesDropdown}
								<div class="col form-group">
									<label class="form-label" for="holiday-state">State/Region</label>
									<select id="holiday-state" bind:value={config.holidays.state}>
										{#each Object.entries(availableStates) as [code, name]}
											<option value={code}>{name}</option>
										{/each}
									</select>
								</div>
							{/if}
						</div>
					{/if}

					<div class="form-group mt-2">
						<label class="form-label" for="ical-import">Import Calendar Events</label>
						<input id="ical-import" type="file" accept=".ics,.ical" multiple on:change={handleImportICal} />
						<p class="form-hint">Import one or more .ics files for specific events (year-specific)</p>
					</div>
				</div>
			</div>

			<!-- Page Selection -->
			<div class="accordion-item">
				<button class="accordion-header" on:click={() => toggleSection('pages')}>
					<span>Page Selection</span>
					<span>{openSections.pages ? '-' : '+'}</span>
				</button>
				<div class="accordion-content" class:open={openSections.pages}>
					<p class="text-muted mb-2">Select which sections to include in your planner:</p>

					<label class="checkbox-label">
						<input type="checkbox" bind:checked={config.enableCover} />
						Cover Page
					</label>

					<label class="checkbox-label">
						<input type="checkbox" bind:checked={config.enableIndex} />
						Index Pages
					</label>

					<label class="checkbox-label">
						<input type="checkbox" bind:checked={config.enableGuide} />
						Guide & Symbol Legend
					</label>

					<label class="checkbox-label">
						<input type="checkbox" bind:checked={config.enableIntention} />
						Intention Page
					</label>

					<label class="checkbox-label">
						<input type="checkbox" bind:checked={config.enableGoals} />
						Goals Page
					</label>

					<label class="checkbox-label">
						<input type="checkbox" bind:checked={config.enableFutureLog} />
						Future Log (2 pages)
					</label>

					<label class="checkbox-label">
						<input type="checkbox" bind:checked={config.enableMonthlyPages} />
						Monthly Pages (Timeline + Action Plan)
					</label>
					{#if config.enableMonthlyPages}
						<label class="checkbox-label" style="margin-left: 1.5rem;">
							<input type="checkbox" bind:checked={config.monthlyReflectionEnabled} />
							Include Monthly Reflection Pages
						</label>
					{/if}

					<label class="checkbox-label">
						<input type="checkbox" bind:checked={config.enableWeeklyPages} />
						Weekly Pages (Action Plan)
					</label>
					{#if config.enableWeeklyPages}
						<label class="checkbox-label" style="margin-left: 1.5rem;">
							<input type="checkbox" bind:checked={config.weeklyReflectionEnabled} />
							Include Weekly Reflection Pages
						</label>
					{/if}

					<label class="checkbox-label">
						<input type="checkbox" bind:checked={config.enableDailyPages} />
						Daily Pages (365 pages)
					</label>

					<label class="checkbox-label">
						<input type="checkbox" bind:checked={config.enableHabitTracker} />
						Monthly Habit Tracker
					</label>

					<label class="checkbox-label">
						<input type="checkbox" bind:checked={config.enableCollections} />
						Collections Section
					</label>
				</div>
			</div>

			<!-- Navigation Links -->
			<div class="accordion-item">
				<button class="accordion-header" on:click={() => toggleSection('navigation')}>
					<span>Navigation Links</span>
					<span>{openSections.navigation ? '-' : '+'}</span>
				</button>
				<div class="accordion-content" class:open={openSections.navigation}>
					<p class="form-hint mb-1">Configure which navigation links appear in page headers.</p>

					<div class="form-group">
						<p class="form-label">Reference/Yearly Pages</p>
						<p class="form-hint mb-1">Index, Guide, Intention, Goals, Future Log, Collections</p>
						{#each config.navigationLinks.filter(l => REFERENCE_NAV_IDS.includes(l.id)) as link}
							{@const pageEnabled =
								link.id === 'guide' ? config.enableGuide :
								link.id === 'index' ? config.enableIndex :
								link.id === 'future-log' ? config.enableFutureLog :
								link.id === 'intention' ? config.enableIntention :
								link.id === 'goals' ? config.enableGoals :
								link.id === 'collections' ? config.enableCollections :
								true
							}
							<label class="checkbox-label" class:disabled={!pageEnabled}>
								<input type="checkbox" bind:checked={link.enabled} disabled={!pageEnabled} />
								{link.label}
							</label>
						{/each}
					</div>

					<div class="form-group">
						<p class="form-label">Calendar Pages</p>
						<p class="form-hint mb-1">Monthly, Weekly, Daily, Habit Tracker (defaults: Idx, Mo, Hab, Wk, Col)</p>
						{#each config.navigationLinks as link}
							{@const pageEnabled =
								link.id === 'guide' ? config.enableGuide :
								link.id === 'index' ? config.enableIndex :
								link.id === 'monthly' ? config.enableMonthlyPages :
								link.id === 'weekly' ? config.enableWeeklyPages :
								link.id === 'future-log' ? config.enableFutureLog :
								link.id === 'intention' ? config.enableIntention :
								link.id === 'goals' ? config.enableGoals :
								link.id === 'habits' ? config.enableHabitTracker :
								link.id === 'collections' ? config.enableCollections :
								true
							}
							<label class="checkbox-label" class:disabled={!pageEnabled}>
								<input type="checkbox" bind:checked={link.enabledOnCalendar} disabled={!pageEnabled} />
								{link.label}
							</label>
						{/each}
					</div>
				</div>
			</div>

			<!-- Monthly Habit Tracker -->
			<div class="accordion-item">
				<button class="accordion-header" on:click={() => toggleSection('habits')}>
					<span>Monthly Habits ({config.habits.length})</span>
					<span>{openSections.habits ? '-' : '+'}</span>
				</button>
				<div class="accordion-content" class:open={openSections.habits}>
					<p class="text-muted mb-2">Define habits to track (leave blank for write-in):</p>

					{#each config.habits as habit, i}
						<div class="list-item">
							<span class="text-muted">{i + 1}.</span>
							<input type="text" bind:value={habit.name} placeholder="Habit name..." />
							<button class="btn-remove" on:click={() => removeHabit(habit.id)}>x</button>
						</div>
					{/each}

					<button class="btn btn-secondary mt-2" on:click={addHabit}>+ Add Habit</button>
				</div>
			</div>

			<!-- Custom Codes -->
			<div class="accordion-item">
				<button class="accordion-header" on:click={() => toggleSection('customCodes')}>
					<span>Custom Codes ({(config.customCodes || []).length})</span>
					<span>{openSections.customCodes ? '-' : '+'}</span>
				</button>
				<div class="accordion-content" class:open={openSections.customCodes}>
					<p class="text-muted mb-2">Recurring events/tasks shown on timeline, weekly, and daily pages (drag to reorder):</p>

					{#each config.customCodes || [] as customCode, i}
						<div
							class="card mb-2"
							style="padding: 12px; cursor: grab;"
							draggable="true"
							on:dragstart={() => handleCodeDragStart(i)}
							on:dragover={(e) => handleCodeDragOver(e, i)}
							on:dragend={handleCodeDragEnd}
							class:dragging={draggedCodeIndex === i}
						>
							<div class="row mb-1">
								<div style="width: 60px;">
									<input
										type="text"
										bind:value={customCode.code}
										placeholder="Code"
										maxlength="4"
										style="text-align: center;"
									/>
								</div>
								<div class="col">
									<input
										type="text"
										bind:value={customCode.description}
										placeholder="Description (e.g., Garbage, Hannah)"
									/>
								</div>
								<button class="btn-remove" on:click={() => removeCustomCode(customCode.id)}>x</button>
							</div>
							<div class="row mb-1">
								<div style="width: 100px;">
									<select bind:value={customCode.type}>
										<option value="task">Task (•)</option>
										<option value="event">Event (o)</option>
									</select>
								</div>
								<div style="width: 110px;">
									<select bind:value={customCode.schedule.frequency}>
										<option value="weekly">Weekly</option>
										<option value="biweekly">Biweekly</option>
									</select>
								</div>
								<div class="col">
									<input
										type="number"
										bind:value={customCode.schedule.spanDays}
										min="1"
										max="14"
										title="Days span"
										placeholder="Days"
									/>
								</div>
							</div>
							<div class="row">
								<div class="col">
									<input
										type="date"
										bind:value={customCode.schedule.startDate}
										title="Start date (anchor for recurring pattern)"
									/>
								</div>
							</div>
						</div>
					{/each}

					<button class="btn btn-secondary mt-2" on:click={addCustomCode}>+ Add Code</button>
				</div>
			</div>

			<!-- Collections -->
			<div class="accordion-item">
				<button class="accordion-header" on:click={() => toggleSection('collections')}>
					<span>Collections ({config.collections.length})</span>
					<span>{openSections.collections ? '-' : '+'}</span>
				</button>
				<div class="accordion-content" class:open={openSections.collections}>
					<p class="text-muted mb-2">Pre-defined collections (generated with pages):</p>

					{#each config.collections as collection}
						<div class="card mb-1" style="padding: 12px;">
							<div class="row">
								<div class="col">
									<input type="text" bind:value={collection.name} placeholder="Collection name" />
								</div>
								{#if collection.template === 'pdf'}
									{#if collection.pdfFilename}
										<div style="width: 80px;">
											<input
												type="number"
												value={collection.pdfCopies || 1}
												min="1"
												max="50"
												on:change={(e) => updatePdfCopies(collection, parseInt(e.currentTarget.value) || 1)}
											/>
										</div>
									{/if}
								{:else}
									<div style="width: 80px;">
										<input type="number" bind:value={collection.pages} min="1" max="50" />
									</div>
								{/if}
								<button class="btn-remove" on:click={() => removeCollection(collection.id)}>x</button>
							</div>
							<div class="row mt-1">
								<select bind:value={collection.template} style="width: auto;" on:change={() => handleTemplateChange(collection)}>
									<option value="dotgrid">Dot Grid</option>
									<option value="lined">Lined</option>
									<option value="grid">Grid</option>
									<option value="checklist">Checklist</option>
									<option value="blank">Blank</option>
									<option value="pdf">PDF Template</option>
								</select>
								{#if collection.template === 'pdf' && collection.pdfFilename}
									<span class="text-muted" style="font-size: 12px; margin-left: 8px;">
										{collection.pdfPageCount} pg × {collection.pdfCopies || 1} = {collection.pages} pages
									</span>
								{/if}
							</div>

							{#if collection.template === 'pdf'}
								<div class="mt-1">
									{#if collection.pdfFilename}
										<p class="text-muted" style="font-size: 12px;">
											{collection.pdfFilename}
											<button class="btn-remove" on:click={() => clearPdfData(collection)}>clear</button>
										</p>
									{:else}
										<input
											type="file"
											accept=".pdf"
											on:change={(e) => handlePdfUpload(e, collection)}
											style="font-size: 12px;"
										/>
									{/if}

									<div class="mt-1">
										<p class="form-hint" style="margin-bottom: 4px;">Overlay nav links:</p>
										<div style="display: flex; gap: 12px; flex-wrap: wrap;">
											<label class="checkbox-label" style="font-size: 12px;">
												<input type="checkbox" checked={collection.pdfNavLinks?.includes('index')} on:change={(e) => togglePdfNavLink(collection, 'index', e.currentTarget.checked)} />
												Idx
											</label>
											<label class="checkbox-label" style="font-size: 12px;">
												<input type="checkbox" checked={collection.pdfNavLinks?.includes('collections')} on:change={(e) => togglePdfNavLink(collection, 'collections', e.currentTarget.checked)} />
												Col
											</label>
										</div>
									</div>

									<div class="mt-1">
										<select bind:value={collection.pdfNavPosition} style="width: auto; font-size: 12px;">
											<option value="top-right">Top Right</option>
											<option value="top-left">Top Left</option>
											<option value="bottom-right">Bottom Right</option>
											<option value="bottom-left">Bottom Left</option>
										</select>
									</div>
								</div>
							{/if}
						</div>
					{/each}

					<button class="btn btn-secondary mt-2" on:click={addCollection}>+ Add Collection</button>

					<div class="form-group mt-3">
						<label class="form-label" for="writein-slots">Write-in Collection Slots</label>
						<input id="writein-slots" type="number" bind:value={config.writeInCollectionSlots} min="0" max="50" />
						<p class="form-hint">Blank slots on the collection index for adding collections on-device</p>
					</div>

					<div class="form-group mt-2">
						<label class="form-label" for="writein-pages">Pages per Write-in Collection</label>
						<input id="writein-pages" type="number" bind:value={config.writeInCollectionPages} min="1" max="20" />
					</div>
				</div>
			</div>

			<!-- Visual Settings -->
			<div class="accordion-item">
				<button class="accordion-header" on:click={() => toggleSection('visual')}>
					<span>Visual Settings</span>
					<span>{openSections.visual ? '-' : '+'}</span>
				</button>
				<div class="accordion-content" class:open={openSections.visual}>
					<div class="form-group">
						<label class="form-label" for="dot-style">Page Background</label>
						<select id="dot-style" bind:value={config.dotStyle}>
							<option value="dots">Dot Grid (bullet journal style)</option>
							<option value="grid">Square Grid (graph paper)</option>
							<option value="lines">Ruled Lines (notebook)</option>
							<option value="blank">Blank (no background)</option>
						</select>
					</div>

					<div class="row">
						<div class="col form-group">
							<label class="form-label" for="dot-spacing">Dot Spacing (mm)</label>
							<input id="dot-spacing" type="number" bind:value={config.dotSpacing} min="3" max="10" step="0.5" />
						</div>
						<div class="col form-group">
							<label class="form-label" for="dot-size">Dot Size (px)</label>
							<input id="dot-size" type="number" bind:value={config.dotSize} min="0.5" max="3" step="0.5" />
						</div>
					</div>

					<div class="form-group">
						<label class="form-label" for="dot-opacity">Dot Opacity</label>
						<input id="dot-opacity" type="range" bind:value={config.dotOpacity} min="0.1" max="1" step="0.1" />
						<span class="text-muted">{Math.round(config.dotOpacity * 100)}%</span>
					</div>

					<div class="row">
						<div class="col form-group">
							<label class="form-label" for="font-family">Font</label>
							<select id="font-family" bind:value={config.fontFamily}>
								<option value="helvetica">Helvetica (Modern)</option>
								<option value="times">Times (Classic)</option>
								<option value="courier">Courier (Typewriter)</option>
							</select>
						</div>
						<div class="col form-group">
							<label class="form-label" for="font-size">Font Size</label>
							<input id="font-size" type="number" bind:value={config.fontSize} min="8" max="16" />
						</div>
					</div>

					<hr style="margin: 1rem 0; border-color: var(--border-color);" />

					<div class="row">
						<div class="col form-group">
							<label class="form-label" for="text-color">Text Color</label>
							<input id="text-color" type="color" bind:value={config.textColor} style="width: 100%; height: 2rem;" />
						</div>
						<div class="col form-group">
							<label class="form-label" for="line-color">Line/Dot Color</label>
							<input id="line-color" type="color" bind:value={config.lineColor} style="width: 100%; height: 2rem;" />
						</div>
					</div>

					<div class="form-group">
						<label class="form-label" for="line-opacity">Line Opacity</label>
						<input id="line-opacity" type="range" bind:value={config.lineOpacity} min="0.1" max="1" step="0.1" />
						<span class="text-muted">{Math.round(config.lineOpacity * 100)}%</span>
					</div>
				</div>
			</div>

			<!-- Notes Preservation (Advanced) -->
			<div class="accordion-item">
				<button class="accordion-header" on:click={() => toggleSection('deviceSync')}>
					<span>Notes Preservation (Advanced)</span>
					<span>{openSections.deviceSync ? '-' : '+'}</span>
				</button>
				<div class="accordion-content" class:open={openSections.deviceSync}>
					<p class="form-hint mb-2">
						<strong>Preserve Editable Handwriting</strong><br>
						Unlike PDF export, this workflow preserves your handwriting as editable strokes.
						Requires <a href="{resolve('/docs')}#notes-preservation">SSH access</a> to your reMarkable.
					</p>

					<!-- Step indicators -->
					<div class="sync-steps mb-2">
						<span class="step" class:active={deviceSyncStep === 'upload'}>Upload</span>
						<span class="step-arrow">&gt;</span>
						<span class="step" class:active={deviceSyncStep === 'review'}>Review</span>
						<span class="step-arrow">&gt;</span>
						<span class="step" class:active={deviceSyncStep === 'configure'}>Config</span>
						<span class="step-arrow">&gt;</span>
						<span class="step" class:active={deviceSyncStep === 'complete'}>Download</span>
					</div>

					{#if deviceSyncError}
						<div class="user-message error mb-1">
							<span>{deviceSyncError}</span>
							<button class="dismiss-btn" on:click={() => deviceSyncError = null}>&times;</button>
						</div>
					{/if}

					<!-- Step 1: Upload -->
					{#if deviceSyncStep === 'upload'}
						<div class="sync-step-content">
							<p style="font-size: 0.9em; margin-bottom: 8px;">
								First, download your document from your reMarkable via SSH:
							</p>
							<pre class="command-block"><code>scp -r root@10.11.99.1:/home/root/.local/share/remarkable/xochitl/UUID ./my-doc
zip -r my-doc.zip my-doc/</code></pre>
							<p style="font-size: 0.85em; color: var(--text-muted); margin: 8px 0;">
								Replace UUID with your document's folder name. See <a href="{resolve('/docs')}#notes-preservation">docs</a> to find it.
							</p>
							<label class="upload-zone">
								<input type="file" accept=".zip" on:change={handleDeviceSyncUpload} />
								<span>Drop ZIP here or click to browse</span>
							</label>
						</div>
					{/if}

					<!-- Step 2: Review -->
					{#if deviceSyncStep === 'review' && deviceSyncInfo}
						<div class="sync-step-content">
							<div class="info-card">
								<h4>{deviceSyncInfo.visibleName}</h4>
								<dl class="info-grid">
									<dt>Pages</dt>
									<dd>{deviceSyncInfo.pageCount}</dd>
									<dt>Pages with handwriting</dt>
									<dd>{deviceSyncInfo.pagesWithRmFiles}</dd>
									<dt>Has PDF</dt>
									<dd>{deviceSyncInfo.hasPdf ? 'Yes' : 'No'}</dd>
								</dl>
							</div>
							<div class="sync-nav">
								<button class="btn btn-secondary" on:click={deviceSyncBack}>← Back</button>
								<button class="btn btn-primary" on:click={deviceSyncNext}>Configure Template →</button>
							</div>
						</div>
					{/if}

					<!-- Step 3: Configure -->
					{#if deviceSyncStep === 'configure'}
						<div class="sync-step-content">
							<p style="font-size: 0.9em; margin-bottom: 8px;">
								Adjust your template settings above (year, sections, visual options), then generate.
							</p>
							<div class="sync-nav">
								<button class="btn btn-secondary" on:click={deviceSyncBack}>← Back</button>
								<button
									class="btn btn-primary"
									on:click={handleDeviceSyncGenerate}
									disabled={deviceSyncProcessing}
								>
									{deviceSyncProcessing ? 'Processing...' : 'Generate & Migrate →'}
								</button>
							</div>
						</div>
					{/if}

					<!-- Step 4: Complete -->
					{#if deviceSyncStep === 'complete' && deviceSyncResultUrl}
						<div class="sync-step-content">
							<div class="info-card success">
								<h4>Migration Complete</h4>
								<p>Your document is ready with handwriting preserved.</p>
							</div>
							<a href={deviceSyncResultUrl} download="remarkable-document.zip" class="btn btn-primary" style="display: block; text-align: center; margin-bottom: 8px;">
								Download ZIP
							</a>
							<p style="font-size: 0.85em; margin-bottom: 8px;">Upload to your device:</p>
							<pre class="command-block"><code>unzip remarkable-document.zip
scp -r NEW-UUID root@10.11.99.1:/home/root/.local/share/remarkable/xochitl/
ssh root@10.11.99.1 systemctl restart xochitl</code></pre>
							<button class="btn btn-secondary mt-1" on:click={resetDeviceSync}>Start Over</button>
						</div>
					{/if}
				</div>
			</div>
		</div>

		<!-- Import/Export Section -->
		<div class="card mt-2">
			<div class="row">
				<button class="btn btn-secondary" on:click={handleExportConfig}>Export Config</button>
				<label class="btn btn-secondary">
					Import Template
					<input type="file" accept=".json,.pdf" on:change={handleImportConfig} style="display:none" />
				</label>
			</div>
			<p class="form-hint mt-1">RapidInk PDFs have your settings embedded. Import one to restore your config and re-export handwriting marks to the new PDF. For reMarkable users who want to preserve native handwriting (selection, erasing), use the Notes Preservation feature instead.</p>

			{#if importedFilename}
				<div class="imported-template-info mt-1">
					<div class="row" style="align-items: center; gap: 0.5rem;">
						<span class="text-muted" style="flex: 1;">{importedFilename}</span>
						<button class="btn-remove" on:click={clearImportedTemplate}>x</button>
					</div>

					{#if importedHandwriting && importedHandwriting.size > 0}
						<label class="checkbox-label mt-1">
							<input type="checkbox" bind:checked={preserveHandwriting} />
							Preserve handwriting ({importedHandwriting.size} pages)
						</label>
					{/if}
				</div>
			{/if}

			{#if configDiff}
				<div class="config-diff mt-1">
					{#if configDiff.unsafeChanges.length > 0}
						<div class="diff-warning">
							<strong>Layout Changes:</strong>
							<ul>
								{#each configDiff.unsafeChanges as change}
									<li>{change}</li>
								{/each}
							</ul>
						</div>
					{/if}

					{#if configDiff.safeChanges.length > 0}
						<div class="diff-safe">
							<strong>Visual Changes:</strong>
							<ul>
								{#each configDiff.safeChanges as change}
									<li>{change}</li>
								{/each}
							</ul>
						</div>
					{/if}

					{#if configDiff.safeChanges.length === 0 && configDiff.unsafeChanges.length === 0}
						<p class="text-muted">No changes from original settings.</p>
					{/if}

					{#if configDiff.unsafeChanges.length > 0 && preserveHandwriting && importedHandwriting?.size}
						<p class="form-hint mt-1" style="color: var(--warning-color);">
							Layout changes may cause handwriting to appear on wrong pages.
						</p>
					{/if}
				</div>
			{/if}
		</div>

		<!-- Generation Buttons -->
		<div class="mt-2">
			{#if config.monthCount > 1}
				<button
					class="btn btn-generate btn-lg"
					style="width: 100%;"
					on:click={() => handleGenerate(true)}
					disabled={generating}
				>
					{generating ? 'Generating...' : 'Generate Sample (1 Month Preview)'}
				</button>
			{/if}

			<button
				class="btn btn-generate btn-lg mt-1"
				style="width: 100%;"
				on:click={() => handleGenerate(false)}
				disabled={generating || (!isShortPlanner && !pdfUrl)}
			>
				{#if !isShortPlanner}
					Generate Full Year PDF
				{:else if generating && config.monthCount === 1}
					Generating...
				{:else}
					Generate {plannerLabel} PDF
				{/if}
			</button>
			{#if !isShortPlanner}
				<p class="form-hint text-center mt-1">
					Full year generation may take 1-2 minutes.
				</p>
			{/if}

			<p class="form-hint text-center mt-1">
				<strong>100% client-side</strong> — nothing is logged or sent to any server.
			</p>

			{#if userMessage}
				<div class="user-message {userMessage.type} mt-1">
					<span>{userMessage.text}</span>
					<button class="dismiss-btn" on:click={() => userMessage = null}>&times;</button>
				</div>
			{/if}
		</div>

		{#if progress}
			<div class="progress-container">
				<div class="progress-bar">
					<div
						class="progress-fill"
						style="width: {(progress.current / progress.total) * 100}%"
					></div>
				</div>
				<p class="progress-text">{progress.message}</p>
			</div>
		{/if}
	</div>

	<!-- Preview Panel -->
	<div class="preview-container">
		<div class="preview-frame">
			{#if pdfUrl}
				<embed src={pdfUrl} type="application/pdf" />
			{:else}
				<div class="preview-placeholder">
					<p>PDF preview will appear here</p>
					<p class="text-muted">Click "Generate {config.monthCount > 1 ? 'Sample' : plannerLabel}" to create a {config.monthCount > 1 ? 'quick preview' : 'PDF'}</p>
				</div>
			{/if}
		</div>

		{#if pdfUrl}
			<button class="btn btn-generate btn-lg mt-2" style="width: 100%;" on:click={handleDownload}>
				Download PDF {isSampleMode ? '(Sample)' : ''}
			</button>
		{/if}
	</div>
</div>

<style>
	.page-header {
		display: flex;
		justify-content: space-between;
		align-items: center;
		margin-bottom: 1rem;
		padding-bottom: 0.5rem;
		border-bottom: 1px solid var(--border-color);
	}

	.page-header h1 {
		margin: 0;
		font-size: 1.5rem;
	}

	.docs-link {
		font-size: 0.9rem;
		color: var(--link-color, #0066cc);
		text-decoration: none;
	}

	.docs-link:hover {
		text-decoration: underline;
	}

	.config-panel {
		max-height: calc(100vh - 120px);
		overflow-y: auto;
	}

	.dragging {
		opacity: 0.5;
		border: 2px dashed var(--color-border);
	}

	.accordion-header {
		width: 100%;
		text-align: left;
		border: none;
		font-size: 14px;
	}

	.user-message {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.5rem;
	}

	.dismiss-btn {
		background: none;
		border: none;
		font-size: 1.2rem;
		cursor: pointer;
		padding: 0 0.25rem;
		opacity: 0.7;
	}

	.dismiss-btn:hover {
		opacity: 1;
	}

	.imported-template-info {
		padding: 0.5rem;
		background: var(--card-background);
		border: 1px solid var(--border-color);
		border-radius: 4px;
	}

	.config-diff {
		font-size: 13px;
	}

	.config-diff ul {
		margin: 0.25rem 0 0 1.25rem;
		padding: 0;
	}

	.config-diff li {
		margin: 0.125rem 0;
	}

	.diff-warning {
		padding: 0.5rem;
		background: rgba(255, 193, 7, 0.1);
		border: 1px solid rgba(255, 193, 7, 0.3);
		border-radius: 4px;
		margin-bottom: 0.5rem;
	}

	.diff-safe {
		padding: 0.5rem;
		background: rgba(40, 167, 69, 0.1);
		border: 1px solid rgba(40, 167, 69, 0.3);
		border-radius: 4px;
	}

	/* Device Sync styles */
	.sync-steps {
		display: flex;
		align-items: center;
		gap: 0.25rem;
		font-size: 0.75rem;
	}

	.sync-steps .step {
		padding: 0.2rem 0.4rem;
		background: var(--bg-subtle, #f5f5f5);
		border-radius: 4px;
		color: var(--text-muted);
		white-space: nowrap;
	}

	.sync-steps .step.active {
		background: var(--primary-color, #0066cc);
		color: white;
	}

	.sync-steps .step-arrow {
		color: var(--text-muted);
	}

	.sync-step-content {
		margin-top: 1rem;
	}

	.command-block {
		background: #1e1e1e;
		color: #d4d4d4;
		padding: 0.75rem;
		border-radius: 4px;
		overflow-x: auto;
		font-size: 0.85rem;
		margin: 0.5rem 0;
	}

	.command-block code {
		font-family: 'Courier New', monospace;
	}

	.upload-zone {
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 2rem;
		border: 2px dashed var(--border-color);
		border-radius: 8px;
		cursor: pointer;
		text-align: center;
		transition: border-color 0.2s, background 0.2s;
	}

	.upload-zone:hover {
		border-color: var(--primary-color);
		background: rgba(0, 102, 204, 0.05);
	}

	.upload-zone input {
		display: none;
	}

	.upload-zone span {
		color: var(--text-muted);
	}

	.info-card {
		background: var(--bg-subtle, #f5f5f5);
		border: 1px solid var(--border-color);
		border-radius: 8px;
		padding: 1rem;
		margin-bottom: 1rem;
	}

	.info-card.success {
		background: rgba(40, 167, 69, 0.1);
		border-color: rgba(40, 167, 69, 0.3);
	}

	.info-card h4 {
		margin: 0 0 0.5rem 0;
		font-size: 1rem;
	}

	.info-card p {
		margin: 0;
		color: var(--text-muted);
		font-size: 0.9rem;
	}

	.info-grid {
		display: grid;
		grid-template-columns: auto 1fr;
		gap: 0.25rem 1rem;
		margin: 0;
		font-size: 0.9rem;
	}

	.info-grid dt {
		color: var(--text-muted);
	}

	.info-grid dd {
		margin: 0;
		font-weight: 500;
	}

	.sync-nav {
		display: flex;
		gap: 0.5rem;
		justify-content: space-between;
		margin-top: 1rem;
	}

	.btn-primary {
		background: var(--primary-color, #0066cc);
		color: white;
		border: none;
		padding: 0.5rem 1rem;
		border-radius: 4px;
		cursor: pointer;
	}

	.btn-primary:hover {
		background: var(--primary-hover, #0052a3);
	}

	.btn-primary:disabled {
		opacity: 0.6;
		cursor: not-allowed;
	}
</style>
