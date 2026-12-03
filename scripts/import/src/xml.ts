/**
 * A small XML reader for spreadsheet files: elements, attributes, text, entities, CDATA, comments. No DTDs and no
 * external entities (a spreadsheet has none), so there is nothing to expand beyond the five named entities and
 * numeric references. Element names lose their namespace prefix (`x:row` → `row`); attribute names are kept whole.
 */

export interface XmlNode {
	readonly name: string;
	readonly attrs: Readonly<Record<string, string>>;
	readonly children: (XmlNode | string)[];
}

const MAX_DEPTH = 64;

const named = (ent: string): string => {
	switch (ent) {
		case "amp":
			return "&";
		case "lt":
			return "<";
		case "gt":
			return ">";
		case "quot":
			return '"';
		case "apos":
			return "'";
		default:
			return "";
	}
};

const escaped = (c: string): string => {
	switch (c) {
		case "&":
			return "&amp;";
		case "<":
			return "&lt;";
		case ">":
			return "&gt;";
		case '"':
			return "&quot;";
		default:
			return c;
	}
};

/** A numeric character reference as the character, or a plain-words error when it names no character at all. */
function character(code: number): string {
	if (!Number.isInteger(code) || code < 0 || code > 0x10ffff)
		throw new Error("XML: a character reference isn't a real character, so the file can't be read");
	return String.fromCodePoint(code);
}

function decode(s: string): string {
	return s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_m, ent: string) => {
		if (ent.startsWith("#x")) return character(parseInt(ent.slice(2), 16));
		if (ent.startsWith("#")) return character(parseInt(ent.slice(1), 10));
		return named(ent);
	});
}

const local = (name: string): string => name.slice(name.indexOf(":") + 1);

/** Parses one XML document into its root element. Throws on markup that isn't well formed. */
export function parseXml(text: string): XmlNode {
	const root: XmlNode = { name: "#root", attrs: {}, children: [] };
	const stack: XmlNode[] = [root];
	let i = 0;
	const top = (): XmlNode => stack[stack.length - 1] ?? root;
	while (i < text.length) {
		const lt = text.indexOf("<", i);
		if (lt === -1) {
			top().children.push(decode(text.slice(i)));
			break;
		}
		if (lt > i) top().children.push(decode(text.slice(i, lt)));
		if (text.startsWith("<!--", lt)) {
			const end = text.indexOf("-->", lt + 4);
			if (end === -1) throw new Error("XML: a comment is never closed");
			i = end + 3;
		} else if (text.startsWith("<![CDATA[", lt)) {
			const end = text.indexOf("]]>", lt + 9);
			if (end === -1) throw new Error("XML: a CDATA section is never closed");
			top().children.push(text.slice(lt + 9, end));
			i = end + 3;
		} else if (text.startsWith("<?", lt)) {
			const end = text.indexOf("?>", lt + 2);
			if (end === -1) throw new Error("XML: a declaration is never closed");
			i = end + 2;
		} else if (text.startsWith("<!", lt)) {
			throw new Error("XML: a DOCTYPE isn't allowed in a spreadsheet file");
		} else if (text.startsWith("</", lt)) {
			const end = text.indexOf(">", lt);
			if (end === -1) throw new Error("XML: a closing tag is never finished");
			const name = local(text.slice(lt + 2, end).trim());
			const open = stack.pop();
			if (open === undefined || open === root || open.name !== name)
				throw new Error(`XML: </${name}> doesn't match`);
			i = end + 1;
		} else {
			let j = lt + 1;
			let quote = "";
			while (j < text.length) {
				const ch = text.charAt(j);
				if (quote) {
					if (ch === quote) quote = "";
				} else if (ch === '"' || ch === "'") quote = ch;
				else if (ch === ">") break;
				j++;
			}
			if (j >= text.length) throw new Error("XML: a tag is never finished");
			let inner = text.slice(lt + 1, j);
			const selfClosing = inner.endsWith("/");
			if (selfClosing) inner = inner.slice(0, -1);
			const m = /^([^\s/>]+)/.exec(inner);
			if (!m?.[1]) throw new Error("XML: a tag has no name");
			const attrs: Record<string, string> = {};
			for (const a of inner.slice(m[1].length).matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
				attrs[a[1] ?? ""] = decode(a[2] ?? a[3] ?? "");
			}
			const node: XmlNode = { name: local(m[1]), attrs, children: [] };
			top().children.push(node);
			if (!selfClosing) {
				if (stack.length > MAX_DEPTH) throw new Error("XML: nested too deeply");
				stack.push(node);
			}
			i = j + 1;
		}
	}
	if (stack.length !== 1) throw new Error("XML: an element is never closed");
	const first = root.children.find((c): c is XmlNode => typeof c !== "string");
	if (!first) throw new Error("XML: no root element");
	return first;
}

export const kids = (n: XmlNode | undefined, name: string): XmlNode[] =>
	n ? n.children.filter((c): c is XmlNode => typeof c !== "string" && c.name === name) : [];

export const kid = (n: XmlNode | undefined, name: string): XmlNode | undefined => kids(n, name)[0];

/** All the text inside an element, in order. */
export function textOf(n: XmlNode | undefined): string {
	if (!n) return "";
	return n.children.map((c) => (typeof c === "string" ? c : textOf(c))).join("");
}

/** Escapes text for writing into XML. */
export const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => escaped(c));
