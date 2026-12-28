// Characters that would end the attribute, the tag or the line, or read as Markdown to a rewrite of the raw text.
const UNSAFE = /[&"<>![\]`\r\n]/g;
const ENCODED = /&#(\d{1,3});/g;

export const encodeAttr = (value: string): string => value.replace(UNSAFE, (ch) => `&#${ch.charCodeAt(0)};`);

export const decodeAttr = (value: string): string => value.replace(ENCODED, (_whole, code: string) => String.fromCharCode(Number(code)));
