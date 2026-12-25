// Post-process LLM output before it reaches the UI: the frontend renders
// plain text (whitespace-pre-wrap), so markdown syntax shows up as literal
// noise. Small models emit it anyway despite instructions — strip it
// deterministically. Line structure and "- " bullets are kept (readable).

export function stripMarkdown(text) {
  if (typeof text !== 'string') return text;
  return text
    .replace(/\\([\\`*_[\]{}.()#+\-|!~])/g, '$1')   // escaped punctuation: \. -> .
    .replace(/^#{1,6}\s*/gm, '')                   // ## headings
    .replace(/\*\*([^*]+)\*\*/g, '$1')             // **bold**
    .replace(/__([^_]+)__/g, '$1')                 // __bold__
    .replace(/(?<![\w*])\*([^*\n]+)\*(?![\w*])/g, '$1') // *italic*
    .replace(/`([^`]+)`/g, '$1')                   // `code`
    .replace(/\$\$/g, '')                          // $$ math blocks
    .trim();
}
