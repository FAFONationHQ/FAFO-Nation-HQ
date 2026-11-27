export const EDITOR_BUILD_STATES = [
  "DRAFT",
  "EDITING",
  "REVIEW_REQUIRED",
  "PREFLIGHT_REQUIRED",
  "PROOF_READY",
  "APPROVAL_PENDING",
  "APPROVED",
  "BLOCKED",
  "SUPERSEDED",
] as const;

export type EditorBuildState = (typeof EDITOR_BUILD_STATES)[number];

export const EDITOR_TRANSFORMATIONS = [
  "POSITION",
  "SCALE",
  "ROTATION",
  "MIRROR_HORIZONTAL",
  "MIRROR_VERTICAL",
] as const;

export type EditorTransformation = (typeof EDITOR_TRANSFORMATIONS)[number];
export type EditorOrientation = "NORMAL" | "MIRRORED_HORIZONTAL" | "MIRRORED_VERTICAL" | "ROTATED_180";
export type EditorMeasurementUnit = "NORMALIZED" | "MILLIMETRES";

const EDITOR_ORIENTATIONS: readonly EditorOrientation[] = ["NORMAL", "MIRRORED_HORIZONTAL", "MIRRORED_VERTICAL", "ROTATED_180"];
const EDITOR_MEASUREMENT_UNITS: readonly EditorMeasurementUnit[] = ["NORMALIZED", "MILLIMETRES"];

export type EditorOwner =
  | Readonly<{ kind: "GUEST"; guestId: string }>
  | Readonly<{ kind: "CUSTOMER"; customerId: string }>
  | Readonly<{ kind: "OPERATOR"; operatorId: string; actingForCustomerId?: string }>;

export type EditorProductBinding = Readonly<{
  catalogProductId: string;
  variantId?: string;
  nationalEditionId?: string;
  productionConfigurationId: string;
  productionMethodId: string;
  productionSurfaceId?: string;
}>;

export type EditorMasterReference = Readonly<{
  designId: string;
  nationalEditionId?: string;
  productionMasterId: string;
  productionMasterVersion: string;
  derivativeId?: string;
  assetId?: string;
  providerQualificationReferenceId?: string;
}>;

export type EditorPosition = Readonly<{ x: number; y: number; unit: EditorMeasurementUnit }>;
export type EditorDimensions = Readonly<{ width: number; height: number; unit: EditorMeasurementUnit }>;
export type EditorTransform = Readonly<{
  scaleX: number;
  scaleY: number;
  rotationDegrees: number;
  orientation: EditorOrientation;
  permitted: readonly EditorTransformation[];
}>;

type EditorElementBase = Readonly<{
  elementId: string;
  layerId: string;
  order: number;
  surfaceId: string;
  active: boolean;
  visible: boolean;
  position: EditorPosition;
  dimensions: EditorDimensions;
  transform: EditorTransform;
}>;

export type EditorArtworkElement =
  | (EditorElementBase & Readonly<{ kind: "ARTWORK"; source: EditorMasterReference }>)
  | (EditorElementBase & Readonly<{ kind: "TEXT"; contentReferenceId: string; contentVersion: string }>);

export type CanonicalEditableState = Readonly<{
  product: EditorProductBinding;
  elements: readonly EditorArtworkElement[];
}>;

export type EditorRevision = Readonly<{
  revisionId: string;
  buildId: string;
  sequence: number;
  parentRevisionId?: string;
  createdAt: string;
  createdBy: EditorOwner;
  stateFingerprint: string;
  state: CanonicalEditableState;
}>;

export type CanonicalEditorBuild = Readonly<{
  buildId: string;
  tenantId: string;
  owner: EditorOwner;
  createdAt: string;
  updatedAt: string;
  version: number;
  state: EditorBuildState;
  product: EditorProductBinding;
  currentRevision: EditorRevision;
}>;

export type CreateEditorBuildInput = Readonly<{
  buildId: string;
  tenantId: string;
  owner: EditorOwner;
  createdAt: string;
  state: CanonicalEditableState;
}>;

export type ReviseEditorBuildInput = Readonly<{
  createdAt: string;
  createdBy: EditorOwner;
  state: CanonicalEditableState;
  nextState?: "EDITING" | "REVIEW_REQUIRED" | "PREFLIGHT_REQUIRED" | "BLOCKED";
}>;

export type RestoreEditorBuildInput = Readonly<{
  buildId: string;
  tenantId: string;
  owner: EditorOwner;
  createdAt: string;
  updatedAt: string;
  version: number;
  state: EditorBuildState;
  currentRevision: EditorRevision;
}>;

export class EditorDomainError extends Error {
  constructor(readonly code: "INVALID_IDENTIFIER" | "INVALID_TIMESTAMP" | "INVALID_BINDING" | "INVALID_ELEMENT" | "INVALID_REVISION" | "INVALID_LIFECYCLE" | "PROHIBITED_BOUNDARY") {
    super(code);
    this.name = "EditorDomainError";
  }
}

const TRANSITIONS: Readonly<Record<EditorBuildState, readonly EditorBuildState[]>> = {
  DRAFT: ["EDITING", "REVIEW_REQUIRED", "BLOCKED"],
  EDITING: ["REVIEW_REQUIRED", "PREFLIGHT_REQUIRED", "BLOCKED"],
  REVIEW_REQUIRED: ["EDITING", "PREFLIGHT_REQUIRED", "BLOCKED"],
  PREFLIGHT_REQUIRED: ["EDITING", "REVIEW_REQUIRED", "PROOF_READY", "BLOCKED"],
  PROOF_READY: ["EDITING", "APPROVAL_PENDING", "BLOCKED"],
  APPROVAL_PENDING: ["EDITING", "REVIEW_REQUIRED", "APPROVED", "BLOCKED"],
  APPROVED: ["SUPERSEDED"],
  BLOCKED: ["EDITING", "REVIEW_REQUIRED"],
  SUPERSEDED: [],
};

const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const PROHIBITED_STATE_KEYS = new Set([
  "cart",
  "cartId",
  "checkout",
  "checkoutId",
  "commerceRegion",
  "currency",
  "fulfillmentDestination",
  "fulfillmentDestinationId",
  "order",
  "orderId",
  "providerJob",
  "providerJobId",
  "retailPrice",
]);

const identifier = (value: string): string => {
  if (!IDENTIFIER.test(value)) throw new EditorDomainError("INVALID_IDENTIFIER");
  return value;
};

const timestamp = (value: string): string => {
  if (!value || !Number.isFinite(Date.parse(value))) throw new EditorDomainError("INVALID_TIMESTAMP");
  return value;
};

const ownerReference = (owner: EditorOwner): string => {
  if (owner.kind === "GUEST") return identifier(owner.guestId);
  if (owner.kind === "CUSTOMER") return identifier(owner.customerId);
  identifier(owner.operatorId);
  if (owner.actingForCustomerId) identifier(owner.actingForCustomerId);
  return owner.operatorId;
};

const assertNoProhibitedBoundary = (value: object) => {
  if (Object.keys(value).some((key) => PROHIBITED_STATE_KEYS.has(key))) {
    throw new EditorDomainError("PROHIBITED_BOUNDARY");
  }
};

function validateProductBinding(binding: EditorProductBinding): void {
  assertNoProhibitedBoundary(binding);
  identifier(binding.catalogProductId);
  if (binding.variantId) identifier(binding.variantId);
  if (binding.nationalEditionId) identifier(binding.nationalEditionId);
  identifier(binding.productionConfigurationId);
  identifier(binding.productionMethodId);
  if (binding.productionSurfaceId) identifier(binding.productionSurfaceId);
}

function validateMasterReference(reference: EditorMasterReference, product: EditorProductBinding): void {
  identifier(reference.designId);
  if (reference.nationalEditionId) identifier(reference.nationalEditionId);
  identifier(reference.productionMasterId);
  identifier(reference.productionMasterVersion);
  if (reference.derivativeId) identifier(reference.derivativeId);
  if (reference.assetId) identifier(reference.assetId);
  if (reference.providerQualificationReferenceId) identifier(reference.providerQualificationReferenceId);
  if (reference.derivativeId && reference.derivativeId === reference.productionMasterId) {
    throw new EditorDomainError("INVALID_BINDING");
  }
  if (reference.nationalEditionId && product.nationalEditionId !== reference.nationalEditionId) {
    throw new EditorDomainError("INVALID_BINDING");
  }
}

function validateElement(element: EditorArtworkElement, product: EditorProductBinding): void {
  identifier(element.elementId);
  identifier(element.layerId);
  identifier(element.surfaceId);
  if (!Number.isSafeInteger(element.order) || element.order < 0) throw new EditorDomainError("INVALID_ELEMENT");
  if (typeof element.active !== "boolean" || typeof element.visible !== "boolean") throw new EditorDomainError("INVALID_ELEMENT");
  if (!EDITOR_MEASUREMENT_UNITS.includes(element.position.unit) || !EDITOR_MEASUREMENT_UNITS.includes(element.dimensions.unit)) throw new EditorDomainError("INVALID_ELEMENT");
  if (!EDITOR_ORIENTATIONS.includes(element.transform.orientation)) throw new EditorDomainError("INVALID_ELEMENT");
  const values = [element.position.x, element.position.y, element.dimensions.width, element.dimensions.height, element.transform.scaleX, element.transform.scaleY, element.transform.rotationDegrees];
  if (!values.every(Number.isFinite) || element.dimensions.width <= 0 || element.dimensions.height <= 0 || element.transform.scaleX <= 0 || element.transform.scaleY <= 0) {
    throw new EditorDomainError("INVALID_ELEMENT");
  }
  if (element.position.unit !== element.dimensions.unit) throw new EditorDomainError("INVALID_ELEMENT");
  if (element.position.unit === "NORMALIZED" && (element.position.x < 0 || element.position.x > 1 || element.position.y < 0 || element.position.y > 1 || element.dimensions.width > 1 || element.dimensions.height > 1)) {
    throw new EditorDomainError("INVALID_ELEMENT");
  }
  if (new Set(element.transform.permitted).size !== element.transform.permitted.length) throw new EditorDomainError("INVALID_ELEMENT");
  if (element.transform.permitted.some((value) => !(EDITOR_TRANSFORMATIONS as readonly string[]).includes(value))) throw new EditorDomainError("INVALID_ELEMENT");
  if ((element.transform.scaleX !== 1 || element.transform.scaleY !== 1) && !element.transform.permitted.includes("SCALE")) throw new EditorDomainError("INVALID_ELEMENT");
  if (element.transform.rotationDegrees !== 0 && !element.transform.permitted.includes("ROTATION")) throw new EditorDomainError("INVALID_ELEMENT");
  if (element.transform.orientation === "MIRRORED_HORIZONTAL" && !element.transform.permitted.includes("MIRROR_HORIZONTAL")) throw new EditorDomainError("INVALID_ELEMENT");
  if (element.transform.orientation === "MIRRORED_VERTICAL" && !element.transform.permitted.includes("MIRROR_VERTICAL")) throw new EditorDomainError("INVALID_ELEMENT");
  if (element.transform.orientation === "ROTATED_180" && !element.transform.permitted.includes("ROTATION")) throw new EditorDomainError("INVALID_ELEMENT");
  if (product.productionSurfaceId && element.surfaceId !== product.productionSurfaceId) throw new EditorDomainError("INVALID_BINDING");
  if (element.kind === "ARTWORK") validateMasterReference(element.source, product);
  else {
    identifier(element.contentReferenceId);
    identifier(element.contentVersion);
  }
}

function cloneOwner(owner: EditorOwner): EditorOwner {
  return owner.kind === "GUEST"
    ? { kind: owner.kind, guestId: owner.guestId }
    : owner.kind === "CUSTOMER"
      ? { kind: owner.kind, customerId: owner.customerId }
      : { kind: owner.kind, operatorId: owner.operatorId, actingForCustomerId: owner.actingForCustomerId };
}

function cloneProduct(product: EditorProductBinding): EditorProductBinding {
  return { ...product };
}

function cloneElement(element: EditorArtworkElement): EditorArtworkElement {
  const base = {
    ...element,
    position: { ...element.position },
    dimensions: { ...element.dimensions },
    transform: { ...element.transform, permitted: [...element.transform.permitted] },
  };
  return element.kind === "ARTWORK"
    ? { ...base, kind: "ARTWORK", source: { ...element.source } }
    : { ...base, kind: "TEXT", contentReferenceId: element.contentReferenceId, contentVersion: element.contentVersion };
}

function immutableState(input: CanonicalEditableState): CanonicalEditableState {
  assertNoProhibitedBoundary(input);
  validateProductBinding(input.product);
  const elementIds = new Set<string>();
  const layerIds = new Set<string>();
  for (const element of input.elements) {
    validateElement(element, input.product);
    if (elementIds.has(element.elementId) || layerIds.has(element.layerId)) throw new EditorDomainError("INVALID_ELEMENT");
    elementIds.add(element.elementId);
    layerIds.add(element.layerId);
  }
  const product = Object.freeze(cloneProduct(input.product));
  const elements = Object.freeze(input.elements.map((element) => {
    const clone = cloneElement(element);
    Object.freeze(clone.position);
    Object.freeze(clone.dimensions);
    Object.freeze(clone.transform.permitted);
    Object.freeze(clone.transform);
    if (clone.kind === "ARTWORK") Object.freeze(clone.source);
    return Object.freeze(clone);
  }));
  return Object.freeze({ product, elements });
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(",")}}`;
}

export function editorStateFingerprint(state: CanonicalEditableState): string {
  const serialized = canonicalJson(state);
  let hash = 0x811c9dc5;
  for (let index = 0; index < serialized.length; index += 1) {
    hash ^= serialized.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return `editor-state-v1-${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

export function editorRevisionId(buildId: string, sequence: number): string {
  identifier(buildId);
  if (!Number.isSafeInteger(sequence) || sequence < 1) throw new EditorDomainError("INVALID_REVISION");
  return `${buildId}:revision:${sequence}`;
}

export function editorBuildTransitionIsAllowed(from: EditorBuildState, to: EditorBuildState): boolean {
  return TRANSITIONS[from]?.includes(to) ?? false;
}

function revision(input: { buildId: string; sequence: number; parentRevisionId?: string; createdAt: string; createdBy: EditorOwner; state: CanonicalEditableState }): EditorRevision {
  const state = immutableState(input.state);
  const result: EditorRevision = {
    revisionId: editorRevisionId(input.buildId, input.sequence),
    buildId: input.buildId,
    sequence: input.sequence,
    parentRevisionId: input.parentRevisionId,
    createdAt: timestamp(input.createdAt),
    createdBy: Object.freeze(cloneOwner(input.createdBy)),
    stateFingerprint: editorStateFingerprint(state),
    state,
  };
  return Object.freeze(result);
}

export function restoreEditorRevision(input: EditorRevision): EditorRevision {
  identifier(input.buildId);
  if (!Number.isSafeInteger(input.sequence) || input.sequence < 1) throw new EditorDomainError("INVALID_REVISION");
  if (input.revisionId !== editorRevisionId(input.buildId, input.sequence)) throw new EditorDomainError("INVALID_REVISION");
  const expectedParent = input.sequence === 1 ? undefined : editorRevisionId(input.buildId, input.sequence - 1);
  if (input.parentRevisionId !== expectedParent) throw new EditorDomainError("INVALID_REVISION");
  ownerReference(input.createdBy);
  const state = immutableState(input.state);
  if (input.stateFingerprint !== editorStateFingerprint(state)) throw new EditorDomainError("INVALID_REVISION");
  return Object.freeze({
    ...input,
    createdAt: timestamp(input.createdAt),
    createdBy: Object.freeze(cloneOwner(input.createdBy)),
    state,
  });
}

export function restoreEditorBuild(input: RestoreEditorBuildInput): CanonicalEditorBuild {
  identifier(input.buildId);
  identifier(input.tenantId);
  ownerReference(input.owner);
  if (!(EDITOR_BUILD_STATES as readonly string[]).includes(input.state)) throw new EditorDomainError("INVALID_LIFECYCLE");
  if (!Number.isSafeInteger(input.version) || input.version < 1) throw new EditorDomainError("INVALID_REVISION");
  const createdAt = timestamp(input.createdAt);
  const updatedAt = timestamp(input.updatedAt);
  if (Date.parse(updatedAt) < Date.parse(createdAt)) throw new EditorDomainError("INVALID_REVISION");
  const currentRevision = restoreEditorRevision(input.currentRevision);
  if (currentRevision.buildId !== input.buildId || currentRevision.sequence !== input.version || Date.parse(currentRevision.createdAt) > Date.parse(updatedAt)) {
    throw new EditorDomainError("INVALID_REVISION");
  }
  return Object.freeze({
    buildId: input.buildId,
    tenantId: input.tenantId,
    owner: Object.freeze(cloneOwner(input.owner)),
    createdAt,
    updatedAt,
    version: input.version,
    state: input.state,
    product: currentRevision.state.product,
    currentRevision,
  });
}

export function createEditorBuild(input: CreateEditorBuildInput): CanonicalEditorBuild {
  identifier(input.buildId);
  identifier(input.tenantId);
  ownerReference(input.owner);
  const createdAt = timestamp(input.createdAt);
  const currentRevision = revision({ buildId: input.buildId, sequence: 1, createdAt, createdBy: input.owner, state: input.state });
  return Object.freeze({
    buildId: input.buildId,
    tenantId: input.tenantId,
    owner: Object.freeze(cloneOwner(input.owner)),
    createdAt,
    updatedAt: createdAt,
    version: 1,
    state: "DRAFT",
    product: currentRevision.state.product,
    currentRevision,
  });
}

export function reviseEditorBuild(build: CanonicalEditorBuild, input: ReviseEditorBuildInput): CanonicalEditorBuild {
  if (["APPROVED", "SUPERSEDED"].includes(build.state)) throw new EditorDomainError("INVALID_LIFECYCLE");
  ownerReference(input.createdBy);
  const createdAt = timestamp(input.createdAt);
  if (Date.parse(createdAt) < Date.parse(build.updatedAt)) throw new EditorDomainError("INVALID_REVISION");
  const nextState = input.nextState ?? "EDITING";
  if (nextState !== build.state && !editorBuildTransitionIsAllowed(build.state, nextState)) throw new EditorDomainError("INVALID_LIFECYCLE");
  const currentRevision = revision({
    buildId: build.buildId,
    sequence: build.currentRevision.sequence + 1,
    parentRevisionId: build.currentRevision.revisionId,
    createdAt,
    createdBy: input.createdBy,
    state: input.state,
  });
  return Object.freeze({
    ...build,
    updatedAt: createdAt,
    version: build.version + 1,
    state: nextState,
    product: currentRevision.state.product,
    currentRevision,
  });
}
