(() => {
  "use strict";

  const calloutLabels = new Set([
    "key insight",
    "important distinction",
    "definition",
    "warning",
    "example",
    "note",
    "conclusion",
    "takeaway",
    "formula",
  ]);
  const followUpHeading = /^ {0,3}#{1,6}\s+Where would you like to explore next\?\s*#*\s*$/im;
  const codeKeywords = {
    javascript: new Set("async await break case catch class const continue debugger default delete do else export extends finally for from function if import in instanceof let new return static super switch this throw try typeof var void while yield".split(" ")),
    typescript: new Set("abstract any as async await boolean break case catch class const continue declare default delete do else enum export extends finally for from function if implements import in infer interface keyof let module namespace never new number object private protected public readonly return static string super switch this throw try type typeof undefined unique unknown var void while yield".split(" ")),
    python: new Set("and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield False None True".split(" ")),
    bash: new Set("case do done elif else esac fi for function if in select then time until while".split(" ")),
  };

  function appendText(parent, text) {
    if (text) parent.append(document.createTextNode(text));
  }

  function renderInline(parent, text) {
    const pattern = /(`+)(.+?)\1|\*\*(.+?)\*\*|__(.+?)__|(?<!\*)\*([^*\n]+)\*|(?<!_)_([^_\n]+)_|\[([^\]]+)\]\((https?:\/\/[^)\s]+|mailto:[^)\s]+)(?:\s+"([^"]*)")?\)|\\\(([^)\n]+)\\\)|\$([^$\n]+)\$/gi;
    let cursor = 0;
    for (const match of text.matchAll(pattern)) {
      appendText(parent, text.slice(cursor, match.index));
      const token = match[0];
      let element;
      if (match[1]) {
        element = document.createElement("code");
        element.textContent = match[2];
      } else if (match[3] || match[4]) {
        element = document.createElement("strong");
        element.textContent = match[3] || match[4];
      } else if (match[5] || match[6]) {
        element = document.createElement("em");
        element.textContent = match[5] || match[6];
      } else if (match[7] && match[8]) {
        element = document.createElement("a");
        element.href = match[8];
        element.textContent = match[7];
        if (match[8].startsWith("http")) {
          element.target = "_blank";
          element.rel = "noopener noreferrer";
        }
        if (match[9]) element.title = match[9];
      } else {
        element = document.createElement("span");
        element.className = "math-inline";
        element.setAttribute("role", "math");
        element.textContent = match[10] || match[11];
      }
      parent.append(element);
      cursor = match.index + token.length;
    }
    appendText(parent, text.slice(cursor));
  }

  function isTableDelimiter(line) {
    return /^\s*\|?[\s:|-]+\|?\s*$/.test(line) && line.includes("-");
  }

  function splitTableRow(line) {
    let value = line.trim();
    if (value.startsWith("|")) value = value.slice(1);
    if (value.endsWith("|")) value = value.slice(0, -1);
    return value.split(/(?<!\\)\|/).map((cell) => cell.replace(/\\\|/g, "|").trim());
  }

  function isListLine(line) {
    return /^\s*(?:[-+*]|\d+[.)])\s+/.test(line);
  }

  function isBlockStart(lines, index) {
    const line = lines[index] || "";
    return /^\s{0,3}(?:```+|~~~+)/.test(line)
      || /^\s{0,3}#{1,6}\s+/.test(line)
      || /^\s{0,3}>/.test(line)
      || /^\s{0,3}(?:[-*_]\s*){3,}$/.test(line)
      || isListLine(line)
      || (index + 1 < lines.length && isTableDelimiter(lines[index + 1]) && line.includes("|"))
      || /^\s*(?:\$\$|\\\[)\s*$/.test(line);
  }

  function appendCodeBlock(parent, source, language) {
    const figure = document.createElement("figure");
    figure.className = "code-block";
    const header = document.createElement("figcaption");
    const languageLabel = document.createElement("span");
    languageLabel.textContent = language || "Code";
    const copy = document.createElement("button");
    copy.type = "button";
    copy.className = "code-copy";
    copy.textContent = "Copy";
    copy.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(source);
        copy.textContent = "Copied";
        window.setTimeout(() => { copy.textContent = "Copy"; }, 1200);
      } catch {
        copy.textContent = "Copy unavailable";
      }
    });
    header.append(languageLabel, copy);
    const pre = document.createElement("pre");
    const code = document.createElement("code");
    if (language) code.dataset.language = language;
    const languageKey = ({
      js: "javascript",
      jsx: "javascript",
      mjs: "javascript",
      ts: "typescript",
      tsx: "typescript",
      py: "python",
      python3: "python",
      sh: "bash",
      shell: "bash",
      zsh: "bash",
    })[String(language).toLowerCase()] || String(language).toLowerCase();
    const keywords = codeKeywords[languageKey];
    if (!keywords) {
      code.textContent = source;
    } else {
      const lines = source.split("\n");
      if (lines.length > 1) code.classList.add("numbered");
      for (const line of lines) {
        const lineElement = document.createElement("span");
        lineElement.className = "code-line";
        appendHighlightedLine(lineElement, line, languageKey, keywords);
        code.append(lineElement);
      }
    }
    pre.append(code);
    figure.append(header, pre);
    parent.append(figure);
  }

  function appendHighlightedLine(parent, line, language, keywords) {
    const pattern = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\/\/.*|#.*|\b[A-Za-z_$][\w$]*\b|\b\d+(?:\.\d+)?\b/g;
    let cursor = 0;
    for (const match of line.matchAll(pattern)) {
      appendText(parent, line.slice(cursor, match.index));
      const token = match[0];
      let kind = "";
      if (/^(["'`])/.test(token)) kind = "string";
      else if (token.startsWith("//") || (token.startsWith("#") && ["python", "bash"].includes(language))) kind = "comment";
      else if (/^\d/.test(token)) kind = "number";
      else if (keywords.has(token)) kind = "keyword";
      else if (["true", "false", "null", "undefined", "None", "True", "False"].includes(token)) kind = "constant";
      if (kind) {
        const element = document.createElement("span");
        element.className = `code-token-${kind}`;
        element.textContent = token;
        parent.append(element);
      } else {
        appendText(parent, token);
      }
      cursor = match.index + token.length;
    }
    appendText(parent, line.slice(cursor));
  }

  function appendTable(parent, lines, start) {
    const headings = splitTableRow(lines[start]);
    const alignments = splitTableRow(lines[start + 1]).map((cell) => {
      if (/^:-+:$/.test(cell)) return "center";
      if (/^-+:$/.test(cell)) return "right";
      return "left";
    });
    const wrapper = document.createElement("div");
    wrapper.className = "table-scroll";
    const table = document.createElement("table");
    table.className = "response-table";
    const thead = document.createElement("thead");
    const headerRow = document.createElement("tr");
    headings.forEach((heading, column) => {
      const cell = document.createElement("th");
      cell.scope = "col";
      cell.style.textAlign = alignments[column] || "left";
      renderInline(cell, heading);
      headerRow.append(cell);
    });
    thead.append(headerRow);
    table.append(thead);

    const body = document.createElement("tbody");
    let index = start + 2;
    while (index < lines.length && lines[index].includes("|") && lines[index].trim()) {
      const values = splitTableRow(lines[index]);
      const row = document.createElement("tr");
      headings.forEach((_, column) => {
        const cell = document.createElement("td");
        cell.style.textAlign = alignments[column] || "left";
        renderInline(cell, values[column] || "");
        row.append(cell);
      });
      body.append(row);
      index += 1;
    }
    table.append(body);
    wrapper.append(table);
    parent.append(wrapper);
    return index;
  }

  function appendList(parent, lines, start) {
    const first = lines[start].match(/^(\s*)([-+*]|\d+[.)])\s+(.*)$/);
    const rootIndent = first[1].length;
    const rootList = document.createElement(/^\d/.test(first[2]) ? "ol" : "ul");
    let stack = [{ indent: rootIndent, list: rootList, item: null }];
    parent.append(rootList);

    let index = start;
    while (index < lines.length) {
      const match = lines[index].match(/^(\s*)([-+*]|\d+[.)])\s+(.*)$/);
      if (!match) {
        if (lines[index].trim() && lines[index].match(/^\s+/) && stack.at(-1)?.item) {
          const continuation = document.createElement("p");
          renderInline(continuation, lines[index].trim());
          stack.at(-1).item.append(continuation);
          index += 1;
          continue;
        }
        break;
      }
      const indent = match[1].length;
      if (indent < rootIndent) break;
      while (stack.length > 1 && indent < stack.at(-1).indent) stack.pop();
      let current = stack.at(-1);
      if (indent > current.indent) {
        if (!current.item) break;
        const nested = document.createElement(/^\d/.test(match[2]) ? "ol" : "ul");
        current.item.append(nested);
        current = { indent, list: nested, item: null };
        stack.push(current);
      } else if (indent === current.indent && current.list.tagName.toLowerCase() !== (/^\d/.test(match[2]) ? "ol" : "ul")) {
        const siblingList = document.createElement(/^\d/.test(match[2]) ? "ol" : "ul");
        (stack.length > 1 ? stack.at(-2).item : parent).append(siblingList);
        current = { indent, list: siblingList, item: null };
        stack[stack.length - 1] = current;
      }
      const item = document.createElement("li");
      renderInline(item, match[3]);
      current.list.append(item);
      current.item = item;
      index += 1;
    }
    return index;
  }

  function appendQuote(parent, quoteLines) {
    const quote = document.createElement("blockquote");
    const first = quoteLines[0] || "";
    const marker = first.match(/^\s*\*\*(Key insight|Important distinction|Definition|Warning|Example|Note|Conclusion|Takeaway|Formula):\*\*\s*(.*)$/i)
      || first.match(/^\s*\*\*(Key insight|Important distinction|Definition|Warning|Example|Note|Conclusion|Takeaway|Formula)\*\*:\s*(.*)$/i)
      || first.match(/^\s*(Key insight|Important distinction|Definition|Warning|Example|Note|Conclusion|Takeaway|Formula)\s*:\s*(.*)$/i);
    if (marker && calloutLabels.has(marker[1].toLowerCase())) {
      const callout = document.createElement("aside");
      const kind = marker[1].toLowerCase().replaceAll(" ", "-");
      callout.className = `response-callout callout-${kind}`;
      callout.setAttribute("aria-label", marker[1]);
      const label = document.createElement("strong");
      label.className = "callout-label";
      label.textContent = marker[1];
      const body = document.createElement("div");
      const content = [marker[2], ...quoteLines.slice(1)].filter(Boolean).join("\n");
      renderBlocks(body, content.split("\n"));
      callout.append(label, body);
      parent.append(callout);
      return;
    }
    renderBlocks(quote, quoteLines);
    parent.append(quote);
  }

  function renderBlocks(parent, lines) {
    let index = 0;
    while (index < lines.length) {
      const line = lines[index];
      if (!line.trim()) { index += 1; continue; }

      const fence = line.match(/^\s{0,3}(```+|~~~+)\s*([^\s`]*)?.*$/);
      if (fence) {
        const content = [];
        index += 1;
        while (index < lines.length) {
          const closingFence = lines[index].match(/^\s{0,3}(`+|~+)\s*$/);
          if (closingFence && closingFence[1][0] === fence[1][0] && closingFence[1].length >= fence[1].length) break;
          content.push(lines[index]);
          index += 1;
        }
        if (index < lines.length) index += 1;
        appendCodeBlock(parent, content.join("\n"), fence[2] || "");
        continue;
      }

      const heading = line.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/);
      if (heading) {
        const element = document.createElement(`h${heading[1].length}`);
        renderInline(element, heading[2]);
        parent.append(element);
        index += 1;
        continue;
      }

      if (/^\s{0,3}(?:[-*_]\s*){3,}$/.test(line)) {
        parent.append(document.createElement("hr"));
        index += 1;
        continue;
      }

      if (/^\s{0,3}>\s?/.test(line)) {
        const quoteLines = [];
        while (index < lines.length && /^\s{0,3}>\s?/.test(lines[index])) {
          quoteLines.push(lines[index].replace(/^\s{0,3}>\s?/, ""));
          index += 1;
        }
        appendQuote(parent, quoteLines);
        continue;
      }

      if (/^\s*(?:\$\$|\\\[)\s*$/.test(line)) {
        const opening = line.trim();
        const closingPattern = opening === "$$" ? /^\s*\$\$\s*$/ : /^\s*\\\]\s*$/;
        const equation = [];
        index += 1;
        while (index < lines.length && !closingPattern.test(lines[index])) {
          equation.push(lines[index]);
          index += 1;
        }
        if (index < lines.length) index += 1;
        const block = document.createElement("div");
        block.className = "math-block";
        block.setAttribute("role", "math");
        const code = document.createElement("code");
        code.textContent = equation.join("\n");
        block.append(code);
        parent.append(block);
        continue;
      }

      if (isListLine(line)) {
        index = appendList(parent, lines, index);
        continue;
      }

      if (index + 1 < lines.length && line.includes("|") && isTableDelimiter(lines[index + 1])) {
        index = appendTable(parent, lines, index);
        continue;
      }

      const paragraphLines = [line.trim()];
      index += 1;
      while (index < lines.length && lines[index].trim() && !isBlockStart(lines, index)) {
        const current = lines[index];
        const hardBreak = /\s{2}$/.test(current);
        paragraphLines.push(`${paragraphLines.pop()}${hardBreak ? "\n" : " "}${current.trim()}`);
        index += 1;
      }
      const paragraph = document.createElement("p");
      renderInline(paragraph, paragraphLines.join(""));
      parent.append(paragraph);
    }
  }

  function extractFollowUps(markdown) {
    const source = String(markdown || "");
    const match = followUpHeading.exec(source);
    if (!match) return { answer: source, questions: [] };
    const answer = source.slice(0, match.index).trim();
    const tail = source.slice(match.index + match[0].length);
    const questions = [];
    for (const line of tail.split(/\r?\n/)) {
      const item = line.match(/^\s*(?:[-*+]|\d+[.)])\s+(.+?)\s*$/);
      if (item && item[1].trim()) questions.push(item[1].trim());
      if (questions.length === 3) break;
    }
    return { answer, questions };
  }

  function render(target, markdown) {
    target.replaceChildren();
    target.classList.add("markdown-body");
    renderBlocks(target, String(markdown || "").replace(/\r\n?/g, "\n").split("\n"));
  }

  window.RamaResponseRenderer = { render, extractFollowUps };
})();
