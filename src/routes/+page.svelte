<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { db, type Document as DbDocument } from '#lib/db';
  import { MovingWindowEditor } from '#lib/movingWindowEditor';
  import { getRenderedSearchParagraphs, getRenderedInputParagraphs, getRenderedDocumentsParagraphs } from '#lib/segmentation';
  import type { FormattedSegment } from '#lib/segmentation';
  import { StepBack, StepForward, Search, X, File, Trash, FilePlus, Copy, ClipboardPaste, Download, ArrowUpToLine, ArrowDownToLine, CircleChevronRight, Undo } from '@lucide/svelte';

  let inputText = $state(''); // This will hold the value of the input field
  let windowRange = $state<[number, number]>([0, 0]); // Track current window bounds reactively
  let omniboxElement: HTMLTextAreaElement;
  let editor = $state<MovingWindowEditor | null>(null);
  let editorText = $derived(editor ? editor.getText() : ''); // This will hold the full text for the preview
  let mode = $state<'INPUT' | 'SEARCH' | 'DOCUMENTS' | 'PARAGRAPH' | null>(null); // Tracks whether the omnibox is in INPUT, SEARCH, or DOCUMENTS mode
  let searchMatches = $state<{ text: string; start: number; end: number }[]>([]);
  let searchQuery = $state('');
  let documents = $state<DbDocument[]>([]); // List of all documents
  let currentDocumentId = $state<number | null>(null);
  let currentDocument = $derived<DbDocument | null>(documents.find((doc) => doc.id === currentDocumentId) ?? null);
  let currentDocumentName = $derived(currentDocument ? currentDocument.name : '');
  let title = $derived(currentDocumentName ? currentDocumentName + ' - Omniedit' : 'Omniedit');
  let statusText = $derived(
    mode === 'SEARCH' ? 'Search'
    : mode === 'DOCUMENTS' ? 'Documents'
    : mode === 'PARAGRAPH' ? 'Paragraph'
    : mode === 'INPUT' ? 'Input'
    : 'Ready'
  );
  let currentDocumentMarkedForDeletion = $state(false); // New state to track deletion marking
  let paragraphStart = $state<number | null>(null); // Track paragraph start position for paragraph mode
  let paragraphEnd = $state<number | null>(null); // Track paragraph end position for paragraph mode

  // Track textarea selection for cursor indicator
  let selectionStart = $state(0);
  let selectionEnd = $state(0);

  // Track IME composition state (e.g. Japanese Kanji input conversion)
  let isComposing = $state(false);

  // Keep the input focused to prevent keyboard flicker and layout shifts on mobile
  function keepFocus(element: HTMLTextAreaElement | null) {
    if (element && document.activeElement !== element) {
      element.focus();
    }
  }

  onMount(async () => {
    // Load or create the 'Scratch' document
    let doc = await db.documents.where('name').equals('Scratch').first();
    if (!doc) {
      const id = await db.documents.add({ name: 'Scratch', content: '' });
      doc = { id, name: 'Scratch', content: '' };
    }
    currentDocumentId = doc.id;

    // Initialize the MovingWindowEditor with the document's full content
    editor = new MovingWindowEditor(doc.content, doc.content.length, 50, 100);

    // Set the input field's initial value to the current window
    inputText = editor.getWindow();

    updatePreview();
    keepFocus(omniboxElement);
    mode = 'INPUT';
    
    // Load all documents for the file list
    loadDocuments();
  });

  // Load all documents from the database
  async function loadDocuments() {
    documents = await db.documents.toArray();
  }

  // Sync the full editor text to the database whenever it changes
  $effect(() => {
    if (currentDocumentId && editorText) {
      db.documents.update(currentDocumentId, { content: editorText });
    }
  });

  // Sync the current document name to the database whenever it changes
  $effect(() => {
    if (currentDocumentId && currentDocumentName) {
      db.documents.update(currentDocumentId, { name: currentDocumentName });
    }
  });

  function updateSelection() {
    if (omniboxElement) {
      selectionStart = omniboxElement.selectionStart;
      selectionEnd = omniboxElement.selectionEnd;
    }
  }

  async function applyOmniboxInput() {
    if (mode === 'SEARCH') {
      searchQuery = omniboxElement.value;
      handleSearch();
    } else if (mode === 'DOCUMENTS') {
      // Rename the current document
      if (currentDocument) {
        currentDocument.name = omniboxElement.value;
      }
    } else if (mode === 'PARAGRAPH') {
      // Update the paragraph content
      if (editor && paragraphStart !== null && paragraphEnd !== null) {
        const newParagraphText = omniboxElement.value;
        editor.replaceRange(paragraphStart, paragraphEnd, newParagraphText);
        paragraphEnd = paragraphStart + newParagraphText.length;
        updatePreview();
      }
    } else {
      if (editor) {
        const oldStart = editor.getWindowStartEnd()[0];
        const selStart = omniboxElement ? omniboxElement.selectionStart : 0;
        const selEnd = omniboxElement ? omniboxElement.selectionEnd : 0;

        editor.update(omniboxElement.value);
        updatePreview();

        const newStart = editor.getWindowStartEnd()[0];
        const deltaStart = newStart - oldStart;

        if (omniboxElement) {
          await tick();
          const maxLen = omniboxElement.value.length;
          const newSelStart = Math.max(0, Math.min(maxLen, selStart - deltaStart));
          const newSelEnd = Math.max(0, Math.min(maxLen, selEnd - deltaStart));
          omniboxElement.setSelectionRange(newSelStart, newSelEnd);
          updateSelection();
        }
      }
    }
  }

  function stepBack() {
    if (editor) {
      editor.moveCursorByWindowSize(-1);
      updatePreview();
      keepFocus(omniboxElement);
    }
  }

  function stepForward() {
    if (editor) {
      editor.moveCursorByWindowSize(1);
      updatePreview();
      keepFocus(omniboxElement);
    }
  }

  async function updatePreview(cursorPos?: number) {
    if (editor) {
      editorText = editor.getText();
      if (mode !== 'PARAGRAPH') {
        inputText = editor.getWindow();
      }
      windowRange = editor.getWindowStartEnd();
      await tick();
      if (omniboxElement && mode !== 'PARAGRAPH') {
        const targetPos = cursorPos ?? (windowRange[1] - windowRange[0]);
        omniboxElement.setSelectionRange(targetPos, targetPos);
        updateSelection();
      }
    }
  }

  function handleSearch() {
    if (!editor || !searchQuery) {
      searchMatches = [];
      return;
    }

    const results: { text: string; start: number; end: number }[] = [];
    try {
      const regex = new RegExp(searchQuery, 'gi'); // Global and case-insensitive search
      let match: RegExpExecArray | null;

      while ((match = regex.exec(editor.getText())) !== null) {
        results.push({
          text: match[0],
          start: match.index,
          end: regex.lastIndex,
        });
        if (regex.lastIndex === match.index) {
          regex.lastIndex++; // Avoid infinite loop on zero-width matches
        }
      }
    } catch {
      // Invalid regex, ignore search
    }
    searchMatches = results;
  }

  function selectMatch(start: number) {
    if (editor) {
      // Position cursor past the match so the match is included in the window
      const text = editor.getText();
      const nextLineBreak = text.indexOf('\n', start);
      const lineEnd = nextLineBreak !== -1 ? nextLineBreak : text.length;
      // Ideal cursor position is start + 50 or lineEnd
      const targetCursor = Math.min(lineEnd, Math.max(start + 1, start + 50));
      editor.setCursor(targetCursor);
      updatePreview();
      searchQuery = '';
      searchMatches = [];
      mode = 'INPUT'; // Switch back to input mode
      keepFocus(omniboxElement); // Focus the main input
    }
  }

  function enterSearchMode() {
    searchQuery = inputText;
    mode = 'SEARCH';
    handleSearch();
    keepFocus(omniboxElement);
  }

  function cancelSearch() {
    searchQuery = '';
    searchMatches = [];
    mode = 'INPUT';
    if (editor) {
      updatePreview();
    }
    keepFocus(omniboxElement);
  }

  function openDocumentsList() {
    mode = 'DOCUMENTS';
    loadDocuments(); // Refresh the document list
    // Show the current document title in the omnibox for renaming
    inputText = currentDocumentName;
    keepFocus(omniboxElement);
  }

  function closeDocumentsList() {
    mode = 'INPUT';
    // Restore the editor window in the omnibox
    updatePreview();
    keepFocus(omniboxElement);
  }

  // New function to mark the current document for deletion
  async function deleteCurrentDocument() {
    if (!currentDocument) return;
    currentDocumentMarkedForDeletion = true;
  }

  // New function to add a new document
  async function addNewDocument() {
    // Create a new document with empty content
    const id = await db.documents.add({ name: '', content: '' });
    const newDoc: DbDocument = { id, name: '', content: '' };
    // Set as current document
    currentDocumentId = newDoc.id;
    currentDocumentMarkedForDeletion = false;
    editor = new MovingWindowEditor('', 0, 50, 100);
    // Keep in DOCUMENTS mode so user can rename
    mode = 'DOCUMENTS';
    // Refresh document list to include the new one
    await loadDocuments();
    // Update UI
    inputText = editor.getWindow();
    windowRange = editor.getWindowStartEnd();
    keepFocus(omniboxElement);
  }

  async function addNewDocumentFromClipboard() {
    let content = '';
    try {
      content = await navigator.clipboard.readText();
    } catch (e) {
      console.error('Failed to read clipboard:', e);
    }
    // Create a new document with clipboard content
    const id = await db.documents.add({ name: '', content });
    const newDoc: DbDocument = { id, name: '', content };
    // Set as current document
    currentDocumentId = newDoc.id;
    currentDocumentMarkedForDeletion = false;
    editor = new MovingWindowEditor(content, content.length, 50, 100);
    // Keep in DOCUMENTS mode so user can rename
    mode = 'DOCUMENTS';
    // Refresh document list to include the new one
    await loadDocuments();
    // Update UI
    inputText = editor.getWindow();
    windowRange = editor.getWindowStartEnd();
    keepFocus(omniboxElement);
  }

  async function copyCurrentDocument() {
    if (!currentDocument) return;
    try {
      await navigator.clipboard.writeText(currentDocument.content);
      // Optional: provide user feedback (e.g., toast) – omitted for brevity
    } catch (e) {
      console.error('Failed to copy document:', e);
    }
  }

  async function downloadCurrentDocument() {
    if (!currentDocument) return;
    const blob = new Blob([currentDocument.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const fileName = currentDocument.name ? `${currentDocument.name}.txt` : 'Untitled.txt';
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function getRenderedParagraphs(): FormattedSegment[][] {
    if (mode === 'SEARCH') {
      return getRenderedSearchParagraphs(editorText, searchMatches);
    }
    if (mode === 'DOCUMENTS') {
      return getRenderedDocumentsParagraphs(documents);
    }
    if (mode === 'PARAGRAPH' && paragraphStart !== null && paragraphEnd !== null) {
      return getRenderedInputParagraphs(editorText, [paragraphStart, paragraphEnd]);
    }
    return getRenderedInputParagraphs(editorText, windowRange);
  }

  async function switchToDocument(doc: DbDocument) {
    if (!editor) return;
    const documentChanged = currentDocument?.id !== doc.id;

    if (currentDocumentMarkedForDeletion && currentDocument && currentDocumentId !== null) {
      if (documentChanged) {
        // Delete the currently marked document
        await db.documents.delete(currentDocumentId);
        currentDocumentMarkedForDeletion = false;
      } else {
        // Unmark and keep the same document
        currentDocumentMarkedForDeletion = false;
        updatePreview();
      }
    }

    if (documentChanged) {
      // Save current document content
      await db.documents.update(currentDocument!.id, { content: editor.getText() });

      // Load new document
      currentDocumentId = doc.id;
      editor = new MovingWindowEditor(doc.content, doc.content.length, 50, 100);

      // Update UI
      inputText = editor.getWindow();
      windowRange = editor.getWindowStartEnd();
    }
    mode = 'INPUT';
    keepFocus(omniboxElement);
  }

  function getParagraphIndexForOffset(text: string, offset: number): number {
    let currentPos = 0;
    const paragraphs = text.split('\n');
    for (let i = 0; i < paragraphs.length; i++) {
      const pLength = paragraphs[i].length;
      if (offset >= currentPos && offset <= currentPos + pLength) {
        return i;
      }
      currentPos += pLength + 1; // +1 for newline
    }
    return paragraphs.length - 1;
  }

  let currentParagraphIndex = $derived(
    editor
      ? getParagraphIndexForOffset(
          editor.getText(),
          mode === 'PARAGRAPH' && paragraphStart !== null ? paragraphStart : windowRange[0]
        )
      : 0
  );

  // Paragraph Mode functions
  function enterParagraphMode(paragraphIndex: number) {
    if (!editor) return;

    const fullText = editor.getText();
    const paragraphs = fullText.split('\n');
    if (paragraphIndex < 0 || paragraphIndex >= paragraphs.length) return;

    let start = 0;
    for (let i = 0; i < paragraphIndex; i++) {
      start += paragraphs[i].length + 1; // +1 for newline
    }
    const paragraphText = paragraphs[paragraphIndex];
    const end = start + paragraphText.length;

    paragraphStart = start;
    paragraphEnd = end;
    inputText = paragraphText;
    mode = 'PARAGRAPH';
    keepFocus(omniboxElement);
  }

  function expandParagraphMode(clickedIndex: number) {
    if (!editor) return;
    const fullText = editor.getText();
    const paragraphs = fullText.split('\n');
    if (clickedIndex < 0 || clickedIndex >= paragraphs.length) return;

    let prevCurrentIndex = currentParagraphIndex;

    const startIdx = Math.min(clickedIndex, prevCurrentIndex);
    const endIdx = Math.max(clickedIndex, prevCurrentIndex);

    let startOffset = 0;
    for (let i = 0; i < startIdx; i++) {
      startOffset += paragraphs[i].length + 1;
    }

    let endOffset = startOffset;
    for (let i = startIdx; i <= endIdx; i++) {
      endOffset += paragraphs[i].length + (i < endIdx ? 1 : 0);
    }

    const combinedText = paragraphs.slice(startIdx, endIdx + 1).join('\n');

    paragraphStart = startOffset;
    paragraphEnd = endOffset;
    inputText = combinedText;
    mode = 'PARAGRAPH';
    keepFocus(omniboxElement);
  }

  function exitParagraphMode() {
    const targetCursor = paragraphEnd;
    mode = 'INPUT';
    paragraphStart = null;
    paragraphEnd = null;
    if (editor && targetCursor !== null) {
      editor.setCursor(targetCursor);
    }
    updatePreview();
    keepFocus(omniboxElement);
  }
</script>

<svelte:head>
  <title>{title}</title>
  <!-- Bulma CSS via CDN -->
  <link
    rel="stylesheet"
    href="https://cdn.jsdelivr.net/npm/bulma@1.0.4/css/bulma.min.css"
    crossorigin="anonymous"
  />
</svelte:head>

<div class="is-flex is-flex-direction-column" style="min-height: 100vh;">
  
  <div class="is-flex">
    <h1 class="title is-size-7 my-1 has-text-weight-normal">
      {title}
    </h1>
    <span class="tag ml-auto">{statusText}</span>
  </div>
  <nav class="navbar px-3">
    <div class="navbar-start buttons">
      {#if mode === 'INPUT'}
        <button class="button is-small" onclick={stepBack} title="Step back">
          <StepBack />
        </button>
        <button class="button is-small" onclick={stepForward} title="Step forward">
          <StepForward />
        </button>
      {/if}
      {#if mode === 'SEARCH'}
        <button class="button is-small" onclick={cancelSearch} title="Cancel search">
          <X />
        </button>
      {:else if mode === 'PARAGRAPH'}
        <button class="button is-small" onclick={exitParagraphMode} title="Exit paragraph mode">
          <X />
        </button>
      {:else if mode === 'DOCUMENTS'}
        <button class="button is-small" onclick={closeDocumentsList} title="Close documents">
          <X />
        </button>
        <button class="button is-small" onclick={addNewDocument} title="New document">
          <FilePlus />
        </button>
        <button class="button is-small" onclick={copyCurrentDocument} title="Copy document">
          <Copy />
        </button>
        <button class="button is-small" onclick={addNewDocumentFromClipboard} title="New document from clipboard">
          <ClipboardPaste />
        </button>
        <button class="button is-small" onclick={downloadCurrentDocument} title="Download document">
          <Download />
        </button>
        <button class="button is-small is-danger" onclick={deleteCurrentDocument} title="Delete document">
          <Trash />
        </button>
      {:else}
        <button class="button is-small" onclick={enterSearchMode} title="Search">
          <Search />
        </button>
        <button class="button is-small" onclick={openDocumentsList} title="Documents">
          <File />
        </button>
      {/if}
    </div>
  </nav>

  <main class="section p-3">
    <div class="field">
      <div class="control">
        <textarea
          bind:this={omniboxElement}
          bind:value={inputText}
          class="textarea"
          rows="1"
          placeholder="Type text or commands..."
          oncompositionstart={() => {
            isComposing = true;
          }}
          oncompositionend={(e) => {
            isComposing = false;
            applyOmniboxInput();
          }}
          oninput={(e) => {
            if (isComposing) return;
            applyOmniboxInput();
          }}
          onkeydown={(e) => {
            if (isComposing || e.isComposing) return;
            if (e.key === 'Escape') {
              if (mode === 'SEARCH') {
                cancelSearch();
              } else if (mode === 'DOCUMENTS') {
                closeDocumentsList();
              } else if (mode === 'PARAGRAPH') {
                exitParagraphMode();
              } else {
                mode = null;
                keepFocus(omniboxElement);
              }
            } else if (mode === 'SEARCH' && e.key === 'Enter') {
              handleSearch();
            } else if (mode === 'INPUT' && e.key === 'Enter') {
              // Insert newline at current window selection position in omnibox
              if (editor) {
                e.preventDefault(); // Prevent the browser from adding a second native newline
                const target = e.target as HTMLTextAreaElement;
                const windowStart = editor.getWindowStartEnd()[0];
                const insertPos = windowStart + selectionStart;
                editor.splitLine(insertPos);
                updatePreview();
                keepFocus(omniboxElement);
              }
            } else if (mode === 'INPUT' && e.key === 'Backspace') {
              if (editor) {
                const target = e.target as HTMLTextAreaElement;
                // Check if omnibox is empty and selection is at 0
                if (selectionStart === 0 && selectionEnd === 0 && editor.windowIsAtLineStart) {
                  e.preventDefault();
                  editor.mergeWithPreviousLine();
                  updatePreview();
                  keepFocus(omniboxElement);
                }
              }
            }
          }}
          onkeyup={updateSelection}
          onclick={updateSelection}
          onselect={updateSelection}
        ></textarea>
      </div>
    </div>
    <div class="content">
      {#if mode === 'SEARCH' || mode === 'INPUT' || mode === 'PARAGRAPH' || mode === null}
        {#each getRenderedParagraphs() as paragraph, pIndex}
          {#if mode === 'INPUT' || mode === 'PARAGRAPH'}
            <!-- svelte-ignore a11y_click_events_have_key_events -->
            <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
            <p class="pre-wrap pl-5" style="position: relative; cursor: pointer;" onclick={() => enterParagraphMode(pIndex)}>
              {#if pIndex < currentParagraphIndex}
                <!-- svelte-ignore a11y_click_events_have_key_events -->
                <!-- svelte-ignore a11y_no_static_element_interactions -->
                <span class="paragraph-start-icon" onclick={(e) => { e.stopPropagation(); expandParagraphMode(pIndex); }}>
                  <ArrowUpToLine />
                </span>
              {:else if pIndex > currentParagraphIndex}
                <!-- svelte-ignore a11y_click_events_have_key_events -->
                <!-- svelte-ignore a11y_no_static_element_interactions -->
                <span class="paragraph-start-icon" onclick={(e) => { e.stopPropagation(); expandParagraphMode(pIndex); }}>
                  <ArrowDownToLine />
                </span>
              {/if}
              {#if paragraph.length === 0}
                <br />
              {:else}
                {#each paragraph as seg}
                  {#if seg.type === 'match'}
                    <button
                      type="button"
                      class="button is-text p-0 is-inline border-0 text-left font-weight-bold style-match-button"
                      title="Jump to match"
                      onclick={() => selectMatch(seg.start)}
                    >
                      <strong>{seg.text}</strong>
                    </button>
                  {:else if seg.type === 'strong'}
                    <strong>{seg.text}</strong>
                  {:else}
                    {seg.text}
                  {/if}
                {/each}
              {/if}
            </p>
          {:else}
            <p class="pre-wrap">
              {#if paragraph.length === 0}
                <br />
              {:else}
                {#each paragraph as seg}
                  {#if seg.type === 'match'}
                    <button
                      type="button"
                      class="button is-text p-0 is-inline border-0 text-left font-weight-bold style-match-button"
                      title="Jump to match"
                      onclick={() => selectMatch(seg.start)}
                    >
                      <strong>{seg.text}</strong>
                    </button>
                  {:else if seg.type === 'strong'}
                    <strong>{seg.text}</strong>
                  {:else}
                    {seg.text}
                  {/if}
                {/each}
              {/if}
            </p>
          {/if}
        {/each}
      {:else if mode === 'DOCUMENTS'}
        {#each documents as doc}
          {const isCurrent = $derived(currentDocument?.id === doc.id)}
          {const docName = $derived(isCurrent ? currentDocumentName : doc.name)}
          <p class="document-with-preview">
            {#if isCurrent}
            <span class="paragraph-start-icon">
            {#if currentDocumentMarkedForDeletion}<Undo />{:else}<CircleChevronRight />{/if}
            </span>
            {/if}
            <button
              class="button is-text p-0"
              title={docName ? `Switch to ${docName}` : 'Switch to Untitled'}
              onclick={() => switchToDocument(doc)}
            >
              {#if docName}{docName}{:else}<i>Untitled</i>{/if}
            </button>: {doc.content.substring(0, 100)}
          </p>
        {/each}
      {:else}
        <p><span class="has-text-info">Preview will appear here…</span></p>
      {/if}
    </div>
  </main>
</div>

<style>
  .paragraph-start-icon :global(.lucide-icon) {
    width: 1.5rem;
    height: 1em;
    margin-left: -1.5rem;  /* matches with left padding pl-5 of paragraph */
  }
  .document-with-preview {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .pre-wrap {
    /* Visible leading whitespaces */
    white-space: pre-wrap;
  }
  
  /* Add hover effect for clickable paragraphs */
  p.pre-wrap:hover {
    background-color: rgba(0, 0, 0, 0.02);
    transition: background-color 0.2s ease;
  }
</style>
