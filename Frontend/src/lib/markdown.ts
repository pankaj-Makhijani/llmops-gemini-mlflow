// Lightweight markdown renderer -- no external dependencies
// Handles the patterns Gemini actually produces:
// **bold**, *italic*, `code`, # headings, bullet lists, numbered lists, blank line paragraphs

export function renderMarkdown(text: string): string {
  const lines = text.split("\n");
  const output: string[] = [];
  let inUl = false;
  let inOl = false;

  function closeUl() {
    if (inUl) { output.push("</ul>"); inUl = false; }
  }
  function closeOl() {
    if (inOl) { output.push("</ol>"); inOl = false; }
  }
  function closeLists() {
    closeUl();
    closeOl();
  }

  function inlineFormat(line: string): string {
    return line
      // **bold**
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      // *italic* (not preceded by another *)
      .replace(/(?<!\*)\*(?!\*)(.+?)(?<!\*)\*(?!\*)/g, "<em>$1</em>")
      // `inline code`
      .replace(/`([^`]+)`/g, "<code>$1</code>");
  }

  for (let i = 0; i < lines.length; i++) {
    const raw  = lines[i];
    const line = raw.trimEnd();

    // Blank line
    if (line.trim() === "") {
      closeLists();
      output.push("<br/>");
      continue;
    }

    // Heading ## or ###
    const h3 = line.match(/^###\s+(.+)/);
    const h2 = line.match(/^##\s+(.+)/);
    const h1 = line.match(/^#\s+(.+)/);
    if (h3) { closeLists(); output.push(`<h3>${inlineFormat(h3[1])}</h3>`); continue; }
    if (h2) { closeLists(); output.push(`<h2>${inlineFormat(h2[1])}</h2>`); continue; }
    if (h1) { closeLists(); output.push(`<h1>${inlineFormat(h1[1])}</h1>`); continue; }

    // Unordered list: "* item" or "- item"
    const ulMatch = line.match(/^[\*\-]\s+(.+)/);
    if (ulMatch) {
      closeOl();
      if (!inUl) { output.push("<ul>"); inUl = true; }
      output.push(`<li>${inlineFormat(ulMatch[1])}</li>`);
      continue;
    }

    // Ordered list: "1. item"
    const olMatch = line.match(/^\d+\.\s+(.+)/);
    if (olMatch) {
      closeUl();
      if (!inOl) { output.push("<ol>"); inOl = true; }
      output.push(`<li>${inlineFormat(olMatch[1])}</li>`);
      continue;
    }

    // Regular paragraph line
    closeLists();
    output.push(`<p>${inlineFormat(line)}</p>`);
  }

  closeLists();

  // Clean up consecutive <br/> tags -- max one blank line
  return output
    .join("")
    .replace(/(<br\/>){3,}/g, "<br/><br/>")
    .replace(/^(<br\/>)+|(<br\/>)+$/g, "");
}