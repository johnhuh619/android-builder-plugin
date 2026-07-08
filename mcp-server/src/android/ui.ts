import { XMLParser } from 'fast-xml-parser';

export interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface UiNode {
  text: string;
  resourceId: string;
  className: string;
  packageName: string;
  contentDescription: string;
  bounds: Bounds;
}

export interface UiQuery {
  text?: string;
  resourceId?: string;
  className?: string;
  contentDescription?: string;
}

type RawUiNode = {
  text?: string;
  'resource-id'?: string;
  class?: string;
  package?: string;
  'content-desc'?: string;
  bounds?: string;
  node?: RawUiNode | RawUiNode[];
};

export function parseBounds(raw: string): Bounds {
  const match = raw.match(/^\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]$/);

  if (!match) {
    throw new Error(`Invalid UIAutomator bounds: ${raw}`);
  }

  const [, left, top, right, bottom] = match;

  return {
    left: Number(left),
    top: Number(top),
    right: Number(right),
    bottom: Number(bottom)
  };
}

export function centerOf(bounds: Bounds): { x: number; y: number } {
  return {
    x: Math.round((bounds.left + bounds.right) / 2),
    y: Math.round((bounds.top + bounds.bottom) / 2)
  };
}

export function parseUiHierarchy(xml: string): UiNode[] {
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: ''
  });
  const parsed = parser.parse(xml) as { hierarchy?: { node?: RawUiNode | RawUiNode[] } };
  const roots = toArray(parsed.hierarchy?.node);
  const nodes: UiNode[] = [];

  for (const root of roots) {
    collectNodes(root, nodes);
  }

  return nodes;
}

export function findUiElement(nodes: UiNode[], query: UiQuery): UiNode | null {
  if (!hasSelector(query)) {
    return null;
  }

  return nodes.find((node) => matchesQuery(node, query)) ?? null;
}

function collectNodes(raw: RawUiNode, nodes: UiNode[]): void {
  nodes.push({
    text: raw.text ?? '',
    resourceId: raw['resource-id'] ?? '',
    className: raw.class ?? '',
    packageName: raw.package ?? '',
    contentDescription: raw['content-desc'] ?? '',
    bounds: parseBounds(raw.bounds ?? '')
  });

  for (const child of toArray(raw.node)) {
    collectNodes(child, nodes);
  }
}

function matchesQuery(node: UiNode, query: UiQuery): boolean {
  return (
    matchesField(node.text, query.text) &&
    matchesResourceId(node.resourceId, query.resourceId) &&
    matchesField(node.className, query.className) &&
    matchesField(node.contentDescription, query.contentDescription)
  );
}

function hasSelector(query: UiQuery): boolean {
  return (
    hasValue(query.text) ||
    hasValue(query.resourceId) ||
    hasValue(query.className) ||
    hasValue(query.contentDescription)
  );
}

function hasValue(queryValue: string | undefined): boolean {
  return queryValue !== undefined && queryValue !== '';
}

function matchesField(value: string, queryValue: string | undefined): boolean {
  return queryValue === undefined || (queryValue !== '' && value === queryValue);
}

function matchesResourceId(resourceId: string, queryResourceId: string | undefined): boolean {
  return (
    queryResourceId === undefined ||
    (queryResourceId !== '' &&
      (resourceId === queryResourceId || resourceId.endsWith(`:id/${queryResourceId}`)))
  );
}

function toArray<T>(value: T | T[] | undefined): T[] {
  if (value === undefined) {
    return [];
  }

  return Array.isArray(value) ? value : [value];
}
