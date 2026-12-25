// OpenCode plugin contract 2.0: the types of a script plugin, as the module `opencode:plugin`.
// Generated from crates/plugin-abi/schema/v2.json by `bun run generate` (script/gen/plugin-types-ts.ts). Do not edit.
//
// The host registers the real module; this file only types it for `tsc` and editors. Place it beside your plugin
// (or run `opencode-native plugin types <dir>`) and check with `opencode-native plugin check <dir>`.
//
// Handlers that act may be `async`: `await host.confirm({ ... })` and `await host.fetch({ ... })` wait in a
// straight line, and the plugin goes on with other calls meanwhile. A failed wait rejects with an `Error` named
// `HostError`, or `AbortError` when its mount closed first. A task keeps the owner of the handler that started it:
// what it asks for after a wait is still that mount's, or the activation's. `sleep` and `every` keep time on the
// host's clock, with no thread.

declare module "opencode:plugin" {
  // The contract's definitions --------------------------------------------------------------------------------------

  /** Where an absolute node sits: cells from its parent's edges, and its paint order. */
  export type Absolute = {
    top?: number | null
    right?: number | null
    bottom?: number | null
    left?: number | null
    z?: number
  }

  /** What a click asks the host to do. */
  export type Action = {
    name: string
    input?: string | null
    type: "command"
  }

  /** A notice. */
  export type Alert = {
    title: string
    message: string
    action?: Action | null
    size?: PanelSize | null
    centered?: boolean
  }

  export type Align = "stretch" | "start" | "center" | "end"

  /** One of a named group of a scroll's anchors. */
  export type Anchor = {
    group: string
    variant?: string
  }

  /** An anchor and its row in its scroll's content. */
  export type AnchorAt = {
    id: string
    owner: string
    row: number
    index?: number
    variant?: string
  }

  /** A notification and a sound. */
  export type Attention = {
    message: string
    title?: string | null
    notify?: When | null
    sound?: Sound | null
  }

  /** One key of a layer. */
  export type Bind = {
    key: string
    name: string
    title?: string | null
    hold?: boolean
    command?: string | null
  }

  /** A border on a box's edge. */
  export type Border = {
    sides?: Sides
    style?: BorderStyle
    color?: Color | null
    title?: string | null
    title_align?: TitleAlign
    bottom_title?: string | null
    bottom_title_align?: TitleAlign
  }

  export type BorderStyle = "single" | "double" | "rounded" | "heavy"

  export type Button = "left" | "middle" | "right"

  /** What changed since a render's or a surface's last view. */
  export type Changed = {
    all?: boolean
    sessions?: string[]
    lists?: string[]
    messages?: Array<[string, string]>
    locations?: LocationRef[]
    local?: boolean
    size?: boolean
    woken?: boolean
  }

  /** What a click on a node runs. */
  export type Click = {
    action: Action
    on: Press
  }

  /** A theme token path (`text.muted`), a scale step (`interactive.500`), `#rrggbb`, or an Rgba. */
  export type Color = Rgba | string

  /** The composer on screen. */
  export type Composer = {
    text: string
    cursor: number
    focused: boolean
  }

  /** An edit of the composer. */
  export type ComposerEdit = {
    text: string
    type: "set"
  } | {
    text: string
    type: "insert"
  } | {
    type: "submit"
  }

  /** A question with two answers. */
  export type Confirm = {
    title: string
    message: string
    action: Action
    label?: ConfirmLabel
    size?: PanelSize | null
    centered?: boolean
  }

  /** The labels of a confirm's answers. */
  export type ConfirmLabel = {
    confirm?: string | null
    cancel?: string | null
  }

  /** Content a view gave the host (`View::content`). */
  export type ContentRef = number

  /** A dialog the host shows. */
  export type Dialog = {
    title: string
    action: Action
    placeholder?: string | null
    value?: string | null
    description?: string | null
    type: "prompt"
  } | {
    key: string
    type: "close"
  } | {
    dialog: Dialog
    dismissed: Action
    type: "dismissable"
  } | Panel & {
    type: "panel"
  } | Select & {
    type: "select"
  } | Confirm & {
    type: "confirm"
  } | Alert & {
    type: "alert"
  } | ErrorDetails & {
    type: "error-details"
  } | Images & {
    type: "images"
  } | DialogSurface & {
    type: "surface"
  }

  /** A dialog whose body is a new mount of the plugin's dialog surface. */
  export type DialogSurface = {
    surface: string
    key?: string | null
    size?: PanelSize | null
    centered?: boolean
    title?: string | null
  }

  export type DiffView = "unified" | "split"

  /** Where a dropped drag started. */
  export type Dragged = {
    surface: string
    node: string
  }

  export type Edge = "top" | "bottom"

  /** Cells at each edge. */
  export type Edges = {
    top?: number
    right?: number
    bottom?: number
    left?: number
  }

  /** The host's view of an error. */
  export type ErrorDetails = {
    title: string
    error: string
    source?: string | null
    context?: string | null
    back?: Action | null
    reference?: string | null
    key?: string | null
    plugin?: string | null
  }

  /** A session's family: its subagent sessions. */
  export type Family = {
    members: Member[]
    cost: number
    shells?: number
    scripts?: number
    images?: number
    videos?: number
  }

  /** A Markdown code fence. */
  export type Fence = {
    language: string
    info: string
    code: string
    streaming: boolean
    closed: boolean
    key: number
    width?: number
  }

  /** What a `render-fence` request answers. */
  export type Fenced = {
    type: "code"
  } | {
    type: "keep"
  } | {
    lines: Line[]
    fg?: Color | null
    drag?: boolean
    type: "lines"
  }

  /** A request of the HTTP API, which a `reply` request answers. */
  export type Fetch = {
    method: string
    path: string
    query?: Array<[string, string]>
    body?: unknown
    bytes?: boolean
  }

  export type Fit = "contain" | "cover" | "fill"

  /** Where the focus is, for the call's mount. */
  export type Focused = {
    surface: boolean
    node?: string | null
  }

  /** A program the host runs in the foreground. */
  export type Foreground = {
    command: string
    args?: string[]
    cwd?: string | null
  }

  /** What a row shows before its title. */
  export type Gutter = "spinner" | {
    span: Span
  }

  export type Handled = "consume" | "pass"

  /** An image, in base64. */
  export type Image = {
    data: string
    name?: string | null
  }

  /** Images to look through. */
  export type Images = {
    images: Image[]
    index?: number
  }

  /** The host's version, size and location. */
  export type Info = {
    version: string
    size: [number, number]
    location: LocationRef
    failed_plugins?: number
    locale?: string | null
  }

  /** An event the host routes to a handler. */
  export type InputEvent = {
    text: string
    type: "paste"
  } | {
    node: string
    inside: boolean
    type: "hover"
  } | {
    surface: string
    type: "closed"
  } | {
    event: ScrollEvent
    type: "scroll"
  } | {
    node: string
    text: string
    seq?: number
    type: "change"
  } | {
    node: string
    text: string
    type: "submit"
  } | {
    mount: MountId
    mounted: boolean
    slot?: SlotInput | null
    type: "mount"
  } | Key & {
    type: "key"
  } | Pointer & {
    type: "pointer"
  }

  export type Justify = "start" | "end" | "center" | "space-between" | "space-around"

  /** A key. */
  export type Key = {
    key: string
    bind?: string | null
    text?: string | null
  }

  /** A key of a sequence in progress. */
  export type KeymapPending = {
    key: string
    token?: string | null
  }

  /** Keys a plugin takes while its scope holds. */
  export type Layer = {
    scope: LayerScope
    priority?: number
    mode?: string | null
    keys?: Bind[]
    any?: boolean
    paste?: boolean
  }

  /** Where a layer holds. */
  export type LayerScope = "surface" | "composer" | "global" | {
    node: string
  }

  /** How a node takes space in its parent's row or column. */
  export type Layout = {
    width?: Width | null
    grow?: boolean
    shrink?: boolean | null
    min_width?: Width | null
    max_width?: Width | null
    height?: Width | null
    min_height?: Width | null
    max_height?: Width | null
    margin?: Edges | null
    absolute?: Absolute | null
  }

  /** A line of styled text. */
  export type Line = Span[]

  /** An item of a list: a node with an id, and the rows assumed until it is laid out. */
  export type ListItem = {
    node: Node
    estimate?: number
  }

  /** A location: a directory, and a workspace in it. */
  export type LocationRef = {
    directory: string
    workspace?: string | null
  }

  /** A text as the host's text layout counts it: its cells in a row, and its graphemes. */
  export type Measure = {
    cells: number
    graphemes: number
  }

  /** A session of a family. */
  export type Member = {
    id: string
    status: SessionStatus
    updated: number
    parent?: string | null
    jobs?: number
  }

  export type Mode = "dark" | "light"

  /** One mount of a surface; a new generation each time. */
  export type MountId = {
    surface: string
    key: string
    generation: number
  }

  /** A node of a surface's tree. */
  export type Node = {
    id?: string | null
    row?: boolean
    gap?: number
    padding?: [number, number]
    justify?: Justify
    align?: Align
    bg?: Color | null
    layout?: Layout
    on_click?: Click | null
    children?: Node[]
    border?: Border | null
    padding_sides?: Edges | null
    wrap?: boolean
    overflow?: Overflow
    sticky?: Edge | null
    anchor?: Anchor | null
    split?: Split | null
    type: "box"
    visible?: boolean
    focusable?: boolean
    pointer?: boolean
    hover?: Color | null
    hover_events?: boolean
  } | {
    spans: Span[]
    id?: string | null
    fg?: Color | null
    wrap?: Wrap
    truncate?: boolean
    selectable?: boolean
    hover_fg?: Color | null
    layout?: Layout
    on_click?: Click | null
    hover_events?: boolean
    type: "text"
  } | {
    path: string
    type: "slot"
  } | {
    source: Source
    id?: string | null
    type: "markdown"
  } | {
    label: string
    id?: string | null
    type: "spinner"
  } | {
    id?: string | null
    height?: number | null
    follow?: boolean
    layout?: Layout
    children?: Node[]
    notify_top?: string | null
    user_scroll?: boolean
    scrollbar?: boolean
    type: "scroll"
  } | {
    content: Source
    id?: string | null
    view?: DiffView
    filetype?: string | null
    hunks?: string | null
    wrap?: Wrap
    padding?: number
    type: "diff"
  } | {
    id?: string | null
    value?: string
    placeholder?: string
    lines?: number | null
    layout?: Layout
    seen?: number | null
    type: "input"
  } | {
    id?: string | null
    row?: boolean
    items?: ListItem[]
    layout?: Layout
    notify_top?: string | null
    user_scroll?: boolean
    type: "list"
  } | {
    content: Source
    id?: string | null
    filetype?: string | null
    numbers?: boolean
    layout?: Layout
    type: "code"
  } | {
    content: Source
    id?: string | null
    fit?: Fit
    layout?: Layout
    type: "image"
  } | {
    key: string
    type: "keep"
  } | {
    id?: string | null
    layout?: Layout
    version?: number
    animate?: boolean
    type: "canvas"
  } | {
    id?: string | null
    bg?: Color | null
    layout?: Layout
    type: "fence"
  }

  /** A node's place on the screen. */
  export type NodeRect = {
    x: number
    y: number
    width: number
    height: number
  }

  /** Opens a panel surface. */
  export type OpenPanel = {
    surface: string
    session?: string | null
    fullscreen?: boolean
  }

  export type Overflow = "visible" | "hidden"

  /** Opens an overlay surface. */
  export type Overlay = {
    surface: string
    anchor: OverlayAnchor
    width: number
    height: number
  }

  /** Where an overlay's top left corner goes. */
  export type OverlayAnchor = {
    point: {
      x: number
      y: number
    }
  } | {
    node: {
      node: string
    }
  } | {
    edge: ScreenEdge
  } | {
    surface: {
      surface: string
      edge: ScreenEdge
    }
  }

  /** Every token of the page theme, by its path. */
  export type Palette = {
    mode: Mode
    colors: Record<string, Rgba>
  }

  /** A panel dialog, whose body is a `RenderNode`. */
  export type Panel = {
    key: string
    title: Span[]
    body: RenderNode
    size?: PanelSize
    subtitle?: string | null
    actions?: PanelAction[]
    binds?: PanelBind[]
    bleed?: boolean
    centered?: boolean
    bare?: boolean
    close?: string | null
    height?: number | null
    fit_screen?: boolean
  }

  /** A footer action of a panel. */
  export type PanelAction = {
    title: string
    action: Action
    key?: string | null
    color?: Color | null
    close?: boolean
  }

  /** A key of a panel. */
  export type PanelBind = {
    key: string
    title: string
    action: Action
  }

  /** How a panel surface shows. */
  export type PanelInput = {
    width: number
    fullscreen: boolean
    focused: boolean
    forced?: boolean
  }

  export type PanelSize = "medium" | "large" | "xlarge"

  /** A tool call of a session, whose output a node shows. */
  export type PartRef = {
    session: string
    part: string
  }

  /** A TUI plugin, as the host lists it. */
  export type PluginEntry = {
    key: string
    id: string
    origin: PluginOrigin
    status: PluginStatus
    target?: string | null
    active?: boolean
    slow?: string | null
  }

  export type PluginOrigin = "builtin" | "added" | "configured" | "external"

  export type PluginStatus = "active" | "inactive" | "skipped" | "failed" | "pending" | "declined"

  /** A pointer event on a node. */
  export type Pointer = {
    node: string
    kind: PointerKind
    x: number
    y: number
    screen_x: number
    screen_y: number
    button?: Button | null
    from?: Dragged | null
  }

  export type PointerKind = "down" | "up" | "drag" | "wheel-up" | "wheel-down" | "drop"

  export type Press = "down" | "up"

  /** The prompt's mode, and whether its details show. */
  export type PromptInput = {
    shell: boolean
    show_details: boolean
  }

  /** What a `render` and a `render-route` request answer. */
  export type Render = {
    type: "keep"
  } | {
    type: "hide"
  } | {
    node: RenderNode
    type: "show"
  }

  /** The node tree a render and a dialog body draw. */
  export type RenderNode = {
    row?: boolean
    gap?: number
    padding?: [number, number]
    justify?: Justify
    align?: Align
    bg?: Color | null
    layout?: Layout
    on_click?: Click | null
    children?: RenderNode[]
    border?: Border | null
    padding_sides?: Edges | null
    wrap?: boolean
    overflow?: Overflow
    type: "box"
  } | {
    spans: Span[]
    fg?: Color | null
    wrap?: Wrap
    truncate?: boolean
    selectable?: boolean
    hover_fg?: Color | null
    layout?: Layout
    on_click?: Click | null
    type: "text"
  } | {
    path: string
    type: "slot"
  } | {
    text: string
    type: "markdown"
  } | {
    label: string
    type: "spinner"
  }

  /** `#rrggbbaa`; the host writes lowercase. */
  export type Rgba = string

  /** A route of the TUI. */
  export type Route = {
    type: "home"
  } | {
    id: string
    type: "session"
  } | {
    id: string
    name: string
    type: "plugin"
  }

  /** Where a command holds: everywhere, on one of the plugin's routes, or in the host's base mode. */
  export type Scope = "global" | "base" | {
    route: string
  }

  export type ScreenEdge = "top" | "bottom" | "left" | "right"

  /** A scroll verb, an effect of a handler; the host clamps it to the content. */
  export type Scroll = {
    node: string
    align?: ScrollAlign
    type: "to"
  } | {
    offset: number
    type: "offset"
  } | {
    rows: number
    type: "by"
  } | {
    percent: number
    type: "page"
  } | {
    edge: Edge
    type: "edge"
  } | {
    group: string
    by: number
    inset?: number
    type: "step"
  } | {
    type: "forget"
  }

  /** Where a node goes when a `to` verb brings it into view. */
  export type ScrollAlign = {
    type: "start"
  } | {
    type: "keep"
  } | {
    inset?: number
    type: "nearest"
  }

  /** What the host tells a surface about its scrolls. */
  export type ScrollEvent = {
    scroll: string
    anchor: AnchorAt
    type: "landed"
  } | {
    scroll: string
    type: "user-scroll"
  }

  /** A select dialog. */
  export type Select = {
    title: string
    options: SelectOption[]
    action: Action
    placeholder?: string | null
    current?: string | null
    key?: string | null
    actions?: SelectAction[]
    binds?: PanelBind[]
    search?: string | null
    size?: PanelSize | null
    focus?: string | null
    query?: Action | null
    query_delay?: number
    filterless?: boolean
    empty?: Span | null
    note?: Span | null
    centered?: boolean
  }

  /** A footer action of a select. */
  export type SelectAction = {
    title: string
    action: Action
    key?: string | null
    hidden?: string[]
    primary?: boolean | null
    rowless?: boolean
    command?: string | null
    disabled?: boolean
    hidden_all?: boolean
  }

  /** A row of a select. */
  export type SelectOption = {
    title: string
    value: string
    description?: string | null
    footer?: string | null
    category?: string | null
    disabled?: boolean
    footer_color?: Color | null
    gutter?: Gutter | null
    action?: Action | null
    toggle?: string | null
    search_text?: string | null
  }

  /** A session and its status. */
  export type Session = {
    info: SessionInfo
    status: SessionStatus
  }

  export type SessionStatus = "idle" | "running"

  /** The sides a border draws; all of them when left out. */
  export type Sides = {
    top?: boolean
    right?: boolean
    bottom?: boolean
    left?: boolean
  }

  /** What a slot passes to what renders in it. */
  export type SlotInput = {
    session_id?: string | null
    prompt?: PromptInput | null
    width?: number
    height?: number
  }

  export type SlotKind = "prepend" | "append" | "before" | "after" | "replace"

  /** A sound. */
  export type Sound = {
    name: SoundName
    when: When
    volume?: number | null
  }

  export type SoundName = "default" | "question" | "permission" | "error" | "done" | "subagent_done"

  /** What a text-bearing node shows. */
  export type Source = {
    text: string
  } | {
    content: ContentRef
  } | {
    "part-output": PartRef
  }

  /** Styled text. */
  export type Span = {
    text: string
    fg?: Color | null
    bg?: Color | null
    bold?: boolean
    italic?: boolean
    underline?: boolean
    dim?: boolean
    strikethrough?: boolean
    link?: string | null
  }

  /** A row whose first child the user resizes. */
  export type Split = {
    at: number
    min?: number
  }

  /** What a surface's view gets besides the plugin's own state. */
  export type SurfaceInput = {
    width: number
    height: number
    palette: Palette
    full?: boolean
    panel?: PanelInput | null
    changed?: Changed
    slot?: SlotInput | null
  }

  /** Where a surface shows. */
  export type SurfacePlace = {
    name: string
    type: "route"
  } | {
    kind: SlotKind
    path: string
    type: "slot"
  } | {
    name: string
    type: "panel"
  } | {
    name: string
    type: "overlay"
  } | {
    name: string
    type: "dialog"
  }

  /** A session tab. */
  export type Tab = {
    session_id: string
    title?: string | null
    active?: boolean
    busy?: boolean
    attention?: boolean
    unread?: Unread | null
  }

  /** An edit of the session tabs. */
  export type TabEdit = {
    session: string
    type: "open"
  } | {
    session: string
    type: "focus"
  } | {
    session: string
    index: number
    type: "move"
  } | {
    session?: string | null
    type: "close"
  }

  /** What a verb or a read names: a scroll of the plugin's surface, or the transcript. */
  export type Target = {
    surface: string
    id: string
    type: "node"
  } | {
    type: "transcript"
  }

  export type TitleAlign = "left" | "center" | "right"

  /** A toast. */
  export type Toast = {
    variant: Variant
    message: string
    title?: string | null
    session?: string | null
  }

  export type Unread = "activity" | "error"

  export type Variant = "info" | "success" | "warning" | "error"

  export type When = "always" | "focused" | "blurred"

  /** A size in cells or in percent of the parent. */
  export type Width = {
    cells: number
  } | {
    percent: number
  }

  export type Wrap = "word" | "char" | "none"

  // The HTTP API's types (packages/protocol/openapi.json) -------------------------------------------------------

  type _Event1<Kind, Payload> = {
    id: EventID
    created: number
    metadata?: Record<string, unknown>
    type: Kind
    location?: ApiLocationRef
    data: Payload
  }

  type _Event2<Kind, Payload> = {
    id: EventID
    created: number
    metadata?: Record<string, unknown>
    type: Kind
    durable: {
      aggregateID: string
      seq: EventSeq
      version: EventVersionEncodedC77c5abcb68d
    }
    location?: ApiLocationRef
    data: Payload
  }

  type _Event3<Kind, Payload> = {
    id: EventID
    created: number
    metadata?: Record<string, unknown>
    type: Kind
    durable: {
      aggregateID: string
      seq: EventSeq
      version: EventVersionEncodedC3ea984aceae
    }
    location?: ApiLocationRef
    data: Payload
  }

  type _Event4<Kind, Payload> = {
    id: EventID
    metadata?: Record<string, unknown> | null
    location?: LocationPublicRef | null
    type: Kind
    data: Payload
  }

  export type AbsolutePath = string

  export type Admission = {
    hash: string
    mcp: string[]
    skill: string[]
    plugin: string[]
  }

  export type AdmissionKind = "mcp" | "skill" | "plugin"

  export type AdmissionProjectPlugins = {
    ask: boolean
    waiting: Array<{
      target: string
      digest: string
    }>
  }

  export type AgentColor = string

  export type AgentID = string

  export type AgentInfo = {
    id: AgentID
    name: string
    model?: ModelRef
    request: ProviderRequest
    system?: string
    instructions?: string | {
      selected: string
      unselected: string
    }
    description?: string
    mode: "subagent" | "primary" | "all"
    hidden: boolean
    color?: AgentColor
    steps?: number
    permissions: PermissionRuleset
  }

  export type AgentUpdated = _Event1<"agent.updated", unknown>

  export type ApiLocationRef = {
    directory: AbsolutePath
    workspaceID?: WorkspaceID
  }

  export type ApiSessionStatus = {
    type: "idle"
  } | {
    type: "retry"
    attempt: number
    message: string
    action?: {
      reason: string
      provider: string
      title: string
      message: string
      label: string
      link?: string
    }
    next: number
  } | {
    type: "busy"
  }

  export type ArtifactCapability = "static" | "spa" | "server-code" | "sqlite" | "kv" | "blob" | "cron" | "durable-objects"

  export type ArtifactContent = {
    info: ArtifactInfo
    files: Record<string, string>
    omitted: Record<string, number>
    source: "live" | "snapshot"
  }

  export type ArtifactID = string

  export type ArtifactInfo = {
    id: ArtifactID
    provider: ArtifactProviderIDEncoded
    sessionID?: SessionID
    title: string
    entry: string
    url: string
    visibility?: ArtifactVisibility
    time: ArtifactTime
  }

  export type ArtifactInvalidated = _Event1<"artifact.invalidated", {
    runID: OrchestrationRunID
    sessionID?: SessionID
    rootArtifactID: OrchestrationArtifactRecordID
    affectedArtifactIDs: OrchestrationArtifactRecordID[]
    reason: string
  }>

  export type ArtifactProvider = {
    id: ArtifactProviderIDEncoded
    name: string
    capabilities: ArtifactCapability[]
    audiences: ArtifactVisibility[]
    defaultAudience: ArtifactVisibility
    default: boolean
  }

  export type ArtifactProviderIDEncoded = string

  export type ArtifactRegenerationRequested = _Event1<"artifact.regeneration_requested", {
    runID: OrchestrationRunID
    sessionID?: SessionID
    triggerArtifactID: OrchestrationArtifactRecordID
    affectedArtifactIDs: OrchestrationArtifactRecordID[]
    reason: string
  }>

  export type ArtifactRegistered = _Event1<"artifact.registered", {
    runID: OrchestrationRunID
    sessionID?: SessionID
    artifactID: OrchestrationArtifactRecordID
    logicalKey: string
    version: number
    sha256: OrchestrationSha256Hex
    uri: OrchestrationArtifactRef
    versionedUri: string
    canonical: boolean
  }>

  export type ArtifactRemoved = _Event1<"artifact.removed", {
    runID: OrchestrationRunID
    artifactIDs: OrchestrationArtifactRecordID[]
    path: string
    fileDeleted: boolean
  }>

  export type ArtifactTime = {
    created: number
    updated: number
  }

  export type ArtifactUpdated = _Event1<"artifact.updated", unknown>

  export type ArtifactVerified = _Event1<"artifact.verified", {
    runID: OrchestrationRunID
    sessionID?: SessionID
    artifactID: OrchestrationArtifactRecordID
    evidenceIDs: OrchestrationVerificationEvidenceID[]
    sha256: OrchestrationSha256Hex
  }>

  export type ArtifactVisibility = "local" | "private" | "public"

  export type AutomationAction = AutomationActionPrompt | AutomationActionCode | AutomationActionShell

  export type AutomationActionCode = {
    type: "code"
    code: string
    args?: unknown
  }

  /** What it does: { type: "prompt", prompt, to? } sends a prompt; { type: "code", code, args? } runs Code Mode; { type: "shell", command } runs a fixed shell command. */
  export type AutomationActionInput = AutomationPromptActionInput | AutomationCodeActionInput | AutomationShellActionInput

  export type AutomationActionPrompt = {
    type: "prompt"
    prompt: string
    to: AutomationTarget
  }

  export type AutomationActionShell = {
    type: "shell"
    command: string
  }

  export type AutomationCodeActionInput = {
    type: "code"
    code: string
    args?: unknown
  }

  /** A duration such as "90 seconds", "5 minutes" or "2 hours". */
  export type AutomationDuration = string

  export type AutomationID = string

  export type AutomationInfo = {
    id: AutomationID
    name: string
    projectID: ProjectID
    sessionID?: SessionID
    directory: string
    trigger: AutomationTrigger1
    tz: string
    action: AutomationAction
    expires?: number
    status: AutomationStatus
    nextDueAt?: number
    runCount: number
    lastRunAt?: number
    lastOutcome?: AutomationOutcome
    lastOutput?: string
    timeout?: AutomationDuration
    running?: boolean
    state?: unknown
    time: {
      created: number
      updated: number
    }
  }

  export type AutomationOutcome = "fired" | "late" | "skipped" | "disabled" | "failed" | "expired"

  export type AutomationPromptActionInput = {
    type: "prompt"
    prompt: string
    to?: AutomationTarget
  }

  export type AutomationShellActionInput = {
    type: "shell"
    command: string
  }

  export type AutomationStatus = "active" | "paused" | "done"

  export type AutomationTarget = {
    session: SessionID
    subagent?: unknown
    model?: unknown
  } | {
    subagent: AgentID
    session?: unknown
    model?: string
  }

  /** When it runs: { type: "at", at: "in 20 minutes" | "2026-10-27T09:00" }, { type: "every", every: "1 hour" } or { type: "cron", cron: "0 9 * * 1-5" }, each with an optional tz. Or { type: "event", server, event, args? } for an event from a connected MCP server. */
  export type AutomationTrigger = AutomationTriggerAt | AutomationTriggerEvery | AutomationTriggerCron | AutomationTriggerEvent

  export type AutomationTrigger1 = AutomationTriggerAt | AutomationTriggerEvery | AutomationTriggerCron | AutomationTriggerEvent

  export type AutomationTriggerAt = {
    type: "at"
    at: string
    tz?: string
  }

  export type AutomationTriggerCron = {
    type: "cron"
    cron: string
    tz?: string
  }

  export type AutomationTriggerEvent = {
    type: "event"
    server: string
    event: string
    args?: Record<string, unknown>
  }

  export type AutomationTriggerEvery = {
    type: "every"
    every: AutomationDuration
    tz?: string
  }

  export type BlackboardContradiction = _Event1<"blackboard.contradiction", {
    runID: OrchestrationRunID
    sessionID?: SessionID
    entryID: OrchestrationBlackboardEntryID
    contradictsEntryID: OrchestrationBlackboardEntryID
    scope: string
    key: string
    authorNodeID: OrchestrationNodeIDEncoded
  }>

  export type BlackboardPromoted = _Event1<"blackboard.promoted", {
    runID: OrchestrationRunID
    sessionID?: SessionID
    entryID: OrchestrationBlackboardEntryID
    supersededEntryID: OrchestrationBlackboardEntryID
    evidenceID: OrchestrationVerificationEvidenceID
    revision: number
    handle: OrchestrationBlackboardRef
  }>

  export type BlackboardSuperseded = _Event1<"blackboard.superseded", {
    runID: OrchestrationRunID
    sessionID?: SessionID
    previousEntryID: OrchestrationBlackboardEntryID
    replacementEntryID: OrchestrationBlackboardEntryID
    revision: number
  }>

  export type BlackboardWritten = _Event1<"blackboard.written", {
    runID: OrchestrationRunID
    sessionID?: SessionID
    entryID: OrchestrationBlackboardEntryID
    kind: OrchestrationBlackboardEntryKind
    scope: string
    key: string
    revision: number
    status: OrchestrationEpistemicStatus
    verified: boolean
    handle: OrchestrationBlackboardRef
  }>

  export type BlobAudio = {
    type: "audio"
    id: BlobID
    sessionID?: SessionID | null
    mime: string
    bytes: number
    name?: string | null
    metadata?: BlobMetadata | null
    time: {
      created: number
      updated: number
    }
    durationMs?: number | null
  }

  export type BlobFile = {
    type: "file"
    id: BlobID
    sessionID?: SessionID | null
    mime: string
    bytes: number
    name?: string | null
    metadata?: BlobMetadata | null
    time: {
      created: number
      updated: number
    }
  }

  /** A stored blob, such as a generated video or an uploaded image */
  export type BlobID = string

  export type BlobImage = {
    type: "image"
    id: BlobID
    sessionID?: SessionID | null
    mime: string
    bytes: number
    name?: string | null
    metadata?: BlobMetadata | null
    time: {
      created: number
      updated: number
    }
    size?: BlobSize | null
  }

  export type BlobInfo = BlobImage | BlobVideo | BlobAudio | BlobFile

  /** Opaque pagination cursor returned as cursor.previous or cursor.next in the previous response. */
  export type BlobListCursor = string

  export type BlobListResponse = {
    data: BlobInfo[]
    cursor: {
      previous?: BlobListCursor | null
      next?: BlobListCursor | null
    }
  }

  export type BlobMetadata = Record<string, unknown>

  /** Display size in pixels, rotation applied, read from the bytes when stored */
  export type BlobSize = {
    width: number
    height: number
  }

  export type BlobVideo = {
    type: "video"
    id: BlobID
    sessionID?: SessionID | null
    mime: string
    bytes: number
    name?: string | null
    metadata?: BlobMetadata | null
    time: {
      created: number
      updated: number
    }
    size?: BlobSize | null
    durationMs?: number | null
  }

  export type Block = {
    id: string
    sessionID: SessionID
    callID?: string | null
    tool?: string | null
    kind: "approval" | "credential" | "connection" | "unloaded" | "other"
    summary: string
    outcome?: "granted" | "denied" | "cancelled" | null
    created: number | "Infinity" | "-Infinity" | "NaN"
    resolved?: number | "Infinity" | "-Infinity" | "NaN" | null
  }

  export type ChainMember = {
    sessionID: SessionID
    parentID?: SessionID | null
    part: number
    title: string
    directory: string
  }

  export type ChangeEntry = {
    id: string
    sessionID: string
    callID: string
    tool: string
    directory: string
    paths: string[]
    timeCreated: number | "Infinity" | "-Infinity" | "NaN"
  }

  export type ChangeUndone = {
    restored: string[]
    skipped: string[]
  }

  export type CommandInfo = {
    name: string
    description?: string
  }

  export type CommandUpdated = _Event1<"command.updated", unknown>

  export type ConfigAgentEncoded = {
    model?: ConfigModelShort | {
      providerID: string
      model: string
      variant?: string
    }
    request?: {
      headers?: Record<string, string>
      body?: Record<string, unknown>
    }
    system?: string
    description?: string
    mode?: "subagent" | "primary" | "all"
    hidden?: boolean
    color?: string
    steps?: number
    disabled?: boolean
    permissions?: PermissionRuleset
  }

  export type ConfigCommandEncoded = {
    template: string
    description?: string
    agent?: string
    model?: ConfigModelShort | {
      providerID: string
      model: string
      variant?: string
    }
    subagent?: boolean
    subtask?: boolean
  }

  export type ConfigCompactionPercent = string

  export type ConfigDirectoryEncoded = {
    type: "directory"
    path: AbsolutePath
  }

  export type ConfigDocumentEncoded = {
    type: "document"
    path?: AbsolutePath
    info: ConfigInfoEncoded
  }

  export type ConfigEntry = ConfigDocumentEncoded | ConfigDirectoryEncoded

  export type ConfigExperimentalModelProfile = {
    model?: ConfigModelShort | {
      providerID: string
      model: string
      variant?: string
    }
    tiers?: {
      frontier?: ConfigModelShort | {
        providerID: string
        model: string
        variant?: string
      }
      mid?: ConfigModelShort | {
        providerID: string
        model: string
        variant?: string
      }
      cheap?: ConfigModelShort | {
        providerID: string
        model: string
        variant?: string
      }
    }
    failover?: {
      frontier?: ConfigModelShort | {
        providerID: string
        model: string
        variant?: string
      }
      mid?: ConfigModelShort | {
        providerID: string
        model: string
        variant?: string
      }
      cheap?: ConfigModelShort | {
        providerID: string
        model: string
        variant?: string
      }
    }
    fallback_model?: string
  }

  export type ConfigFormatterEntryEncoded = {
    disabled?: boolean
    command?: string[]
    environment?: Record<string, string>
    extensions?: string[]
  }

  export type ConfigIdentityCommandEncoded = {
    type: "command"
    name: string
    command: string[]
  }

  export type ConfigIdentityOidcEncoded = {
    type: "oidc"
    name: string
    issuer: string
    client_id: string
    client_secret?: string
    scope?: string
    token?: ConfigIdentityToken
    callback_port?: number
    redirect_uri?: string
  }

  /** Which token to send: "access" (default), the access token, or "id", the OpenID Connect ID token, for gateways that validate ID tokens. */
  export type ConfigIdentityToken = "access" | "id"

  export type ConfigInfoEncoded = {
    $schema?: string
    shell?: string
    model?: ConfigModelShort | {
      providerID: string
      model: string
      variant?: string
    }
    default_agent?: string
    update?: "disable" | "notify" | "auto"
    share?: "manual" | "auto" | "disabled"
    enterprise?: {
      url?: string
    }
    username?: string
    timezone?: string
    automations?: boolean
    permissions?: PermissionRuleset
    policies?: Array<{
      action: "provider.use" | "tool.use" | "experimental.tool.auto" | "experimental.permission.save" | "experimental.server.pair" | "integration.connect" | "integration.use" | "mcp.use" | "skill.use" | "plugin.use" | "websearch.use"
      resource: string
      effect: "allow" | "deny"
    }>
    agents?: Record<string, ConfigAgentEncoded>
    snapshots?: boolean
    watcher?: {
      ignore?: string[]
    }
    formatter?: boolean | Record<string, ConfigFormatterEntryEncoded>
    lsp?: boolean | Record<string, {
      disabled: true
    } | ConfigLSPServerEncoded>
    media?: {
      image?: {
        auto_resize?: boolean
        max_width?: number
        max_height?: number
        max_base64_bytes?: number
      }
    }
    tool_output?: {
      max_lines?: number
      max_bytes?: number
    }
    mcp?: {
      timeout?: {
        startup?: number
        catalog?: number
        execution?: number
      }
      servers?: Record<string, McpLocalConfigEncoded | McpRemoteConfigEncoded>
    }
    compaction?: {
      auto?: boolean
      background?: boolean
      keep?: {
        tokens?: number
      }
      buffer?: ConfigCompactionPercent | number
      threshold?: ConfigCompactionPercent
      trigger?: number
      rollover?: {
        share?: ConfigCompactionPercent
        tokens?: number
        compactions?: number
        steps?: number
      }
    }
    skills?: string[]
    commands?: Record<string, ConfigCommandEncoded>
    instructions?: string[]
    references?: Record<string, string | ConfigReferenceGitEncoded | ConfigReferenceLocalEncoded>
    websearch?: false | ConfigWebSearchInfoEncoded
    plugins?: Array<string | ConfigPluginEntryEncoded>
    worktree?: ConfigWorktree
    warming?: boolean | ConfigWarmingEncoded
    providers?: Record<string, ConfigProviderEncoded>
    identities?: Record<string, ConfigIdentityOidcEncoded | ConfigIdentityCommandEncoded>
    experimental?: {
      portable_shell_scanner?: boolean
      codemode_vm?: boolean
      verify_min?: boolean
      loop_guard?: boolean
      policy_point?: boolean
      quarantine?: boolean
      skill_pool?: boolean
      session_tools?: boolean
      all_flags?: boolean
      todo?: boolean
      media_blob?: boolean
      session_asset?: boolean
      artifacts?: boolean
      console_watches?: boolean
      model_promotions?: boolean
      model_speeds?: boolean
      full_codemode?: boolean
      codemode_repl?: boolean
      codemode_agents?: boolean
      machines?: boolean
      home_memory?: boolean
      project_overlay?: boolean
      opencode_api?: boolean
      sqlite_fts?: boolean
      orchestration?: boolean | {
        directory?: string
        limits?: {
          max_depth?: number
          max_total_nodes?: number
          max_total_cost_usd?: number | "Infinity" | "-Infinity" | "NaN"
          max_branch_cost_usd?: number | "Infinity" | "-Infinity" | "NaN"
          max_total_tokens?: number | "Infinity" | "-Infinity" | "NaN"
          max_concurrent_nodes?: number
          max_delegations_per_lead?: number
          max_continuations?: number | "Infinity" | "-Infinity" | "NaN"
          node_timeout?: string
        }
        tiers?: {
          frontier?: ConfigModelShort | {
            providerID: string
            model: string
            variant?: string
          }
          mid?: ConfigModelShort | {
            providerID: string
            model: string
            variant?: string
          }
          cheap?: ConfigModelShort | {
            providerID: string
            model: string
            variant?: string
          }
        }
        failover?: {
          frontier?: ConfigModelShort | {
            providerID: string
            model: string
            variant?: string
          }
          mid?: ConfigModelShort | {
            providerID: string
            model: string
            variant?: string
          }
          cheap?: ConfigModelShort | {
            providerID: string
            model: string
            variant?: string
          }
        }
        context?: {
          mission_chars?: number
          claim_chars?: number
          fit_tokens?: number
          summary_tokens?: number
          snapshot_chars?: number
          role_memory_entries?: number
          output_lines?: number
        }
        dispatch?: "auto" | "balanced" | "manual"
        plan_first?: boolean
        disposable?: string[]
        isolate_workers?: boolean
        container_image?: string
        redact?: boolean
        evolution?: {
          runner?: string
          checks?: string[]
          watch?: string[]
          merge_into?: string
          auto?: boolean
        }
      }
      executive_kernel?: boolean
      session_rollover?: boolean
      effects_min?: boolean
      edit_typecheck?: boolean
      lsp_diagnostics?: boolean
      mcp_pin?: boolean
      skill_pin?: boolean
      admission?: boolean
      fs_ops?: boolean
      mission_state?: boolean
      spool_v2?: boolean
      judge_v2?: boolean
      real_trial?: boolean
      orch_prompt_order?: boolean
      orch_escalation?: boolean
      adaptive_recovery?: boolean
      recovery_intelligence?: boolean
      execution_lifecycle?: boolean
      knowledge_index?: boolean
      context_files?: boolean
      advisory_learning?: boolean
      budget?: boolean | {
        session?: number
        chain?: number
        person_daily?: number
        tokens?: {
          session?: number
          chain?: number
          person_daily?: number
        }
      }
      change_record?: boolean
      safe_undo?: boolean
      shell_sandbox?: boolean
      injection_firewall?: boolean
      risk_isolation?: boolean
      skill_runtime?: boolean
      device_rules?: boolean
      auto_verify?: boolean
      request_reader?: boolean
      orch_router_pick?: boolean
      skill_isolation?: boolean
      skill_update?: boolean
      direct_edits?: boolean
      page_check?: boolean
      laptop?: boolean | {
        heartbeat_model?: ConfigModelShort | {
          providerID: string
          model: string
          variant?: string
        }
        models?: {
          planner?: ConfigModelShort | {
            providerID: string
            model: string
            variant?: string
          }
          observer?: ConfigModelShort | {
            providerID: string
            model: string
            variant?: string
          }
          grounder?: ConfigModelShort | {
            providerID: string
            model: string
            variant?: string
          }
          grounder_command?: string
          grounder_endpoint?: string
          heartbeat?: ConfigModelShort | {
            providerID: string
            model: string
            variant?: string
          }
        }
        max_wakes_per_night?: number
        gateway?: {
          poll_interval?: string
          telegram?: {
            token_env: string
            allowed_chat_ids: string[]
            api_base?: string
          }
          discord?: {
            token_env: string
            channel_id: string
            allowed_user_ids: string[]
            api_base?: string
          }
          slack?: {
            token_env: string
            channel: string
            allowed_user_ids: string[]
            api_base?: string
          }
          signal?: {
            account: string
            allowed_numbers: string[]
            api_base: string
          }
          whatsapp?: {
            token_env: string
            phone_number_id: string
            allowed_numbers: string[]
            verify_token_env: string
            app_secret_env: string
            webhook_port?: number
            api_base?: string
          }
        }
        screen_memory?: {
          enabled?: boolean
          interval?: string
          retention_days?: number
          audio?: boolean
          audio_seconds?: number
        }
        voice?: {
          whisper_model?: string
          piper_voice?: string
          wake_word?: string
          source?: string
        }
        handoff?: {
          host: string
          directory?: string
        }
        profile?: "workspace" | "home-ro" | "full"
        system_control?: boolean
        desktop_input?: boolean
        corner_stop?: boolean
        budgets?: {
          max_duration?: string
          max_steps?: number
          max_tokens?: number
          max_cost_usd?: number | "Infinity" | "-Infinity" | "NaN"
          max_consecutive_failures?: number
          warn_ratio?: number | "Infinity" | "-Infinity" | "NaN"
        }
        quiet_hours?: {
          start: string
          end: string
        }
        allowlists?: {
          apps?: string[]
          domains?: string[]
          folders?: string[]
          grant_ttl?: string
        }
      }
      capability_blocks?: boolean
      capability_cards?: boolean
      preview?: boolean
      review?: boolean
      quote_check?: boolean
      keel_tools?: boolean
      keel_doc_checks?: boolean
      output_verifiers?: boolean
      harness_probe?: boolean
      portkey?: boolean
      bifrost?: boolean
      browser_stream_tunnel?: boolean
      rich_media?: boolean
      mcp_apps?: boolean
      sidebar_multi_select?: boolean
      workspace_intel?: boolean
      video_generate?: boolean | {
        model?: ConfigModelShort | {
          providerID: string
          model: string
          variant?: string
        }
        duration?: number
      }
      auto_model?: boolean
      task_models?: {
        plan?: ConfigModelShort
        code?: ConfigModelShort
        debug?: ConfigModelShort
        test?: ConfigModelShort
        review?: ConfigModelShort
        verify?: ConfigModelShort
        research?: ConfigModelShort
        write?: ConfigModelShort
        chat?: ConfigModelShort
      }
      fallback_model?: string
      model_profiles?: Record<string, ConfigExperimentalModelProfile>
      model_profile?: string
      default_skills?: string[]
      part_rows?: boolean
      image_generate?: boolean | {
        model?: ConfigModelShort | {
          providerID: string
          model: string
          variant?: string
        }
      }
      subagent_depth?: number
      subagent_breadth?: number
      command_limits?: Record<string, number>
      location_idle_timeout?: string | false
      machine_relays?: string[] | false
      policies?: Array<{
        action: "provider.use" | "tool.use" | "experimental.tool.auto" | "experimental.permission.save" | "experimental.server.pair" | "integration.connect" | "integration.use" | "mcp.use" | "skill.use" | "plugin.use" | "websearch.use"
        resource: string
        effect: "allow" | "deny"
      }>
      capabilities?: Record<string, "auto" | "on" | "off">
      capability_fallbacks?: Record<string, string[]>
      prompt_improver?: boolean | {
        enabled?: boolean
        mode?: "vague" | "always" | "off"
        confirm_improved?: boolean
        precheck?: boolean
        relevant?: boolean
        relevant_max_files?: number
        conventions?: boolean
        repo_map?: boolean
        repo_map_max_chars?: number
        nudges?: boolean | {
          approach?: boolean
          readability?: boolean
          decisions?: boolean
        }
        command?: string | false
        bypass_prefix?: string | false
        skip_subagents?: boolean
        register_skill?: boolean
      }
    }
  }

  export type ConfigLSPServerEncoded = {
    command: string[]
    extensions?: string[]
    disabled?: boolean
    env?: Record<string, string>
    initialization?: Record<string, unknown>
  }

  export type ConfigModelCapabilities = {
    tools?: boolean
    freeform?: ToolFreeformFormat[]
    input?: string[]
    output?: string[]
    temperature?: boolean
    reasoning?: ConfigModelReasoning
  }

  export type ConfigModelCostEncoded = {
    tier?: {
      type: "context"
      size: number
    }
    input: MoneyUSDPerMillionTokens
    output: MoneyUSDPerMillionTokens
    cache?: {
      read?: MoneyUSDPerMillionTokens
      write?: MoneyUSDPerMillionTokens
    }
  }

  export type ConfigModelEncoded = {
    modelID?: string
    type?: ModelType
    family?: string
    name?: string
    releaseDate?: string
    compatibility?: ModelCompatibility
    package?: string
    realtime?: ModelRealtime
    settings?: ConfigModelSettings
    headers?: Record<string, string>
    body?: Record<string, unknown>
    capabilities?: ConfigModelCapabilities
    variants?: Array<{
      id: string
      settings?: ConfigModelVariantSettings
      headers?: Record<string, string>
      body?: Record<string, unknown>
    }>
    cost?: ConfigModelCostEncoded | ConfigModelCostEncoded[]
    disabled?: boolean
    limit?: {
      context?: number
      input?: number
      output?: number
    }
  }

  export type ConfigModelReasoning = {
    supported: false
  } | {
    supported: true
    toggle?: boolean
    effort?: string[]
    budget?: {
      min?: number
      max?: number
    }
  }

  export type ConfigModelSettings = Record<string, unknown>

  export type ConfigModelShort = string

  export type ConfigModelVariantSettings = Record<string, unknown>

  export type ConfigPluginEntryEncoded = {
    package: string
    options?: Record<string, unknown>
  }

  /** How to read the gateway's model list: `openai` reads model IDs, `openrouter` also limits, modalities, tool and reasoning support and prices, `litellm` reads LiteLLM's `/v1/model/info`. */
  export type ConfigProviderDiscoveryFormat = "openai" | "openrouter" | "litellm"

  export type ConfigProviderEncoded = {
    canonical?: ProviderID
    name?: string
    env?: string[]
    package?: string
    compatibility?: ProviderCompatibility
    settings?: ConfigProviderSettings
    headers?: Record<string, string>
    body?: Record<string, unknown>
    identity?: string
    discovery?: {
      format: ConfigProviderDiscoveryFormat
      path?: string
    }
    models?: Record<string, ConfigModelEncoded>
  }

  export type ConfigProviderSettings = Record<string, unknown>

  export type ConfigReferenceGitEncoded = {
    repository: string
    branch?: string
    description?: string
    hidden?: boolean
  }

  export type ConfigReferenceLocalEncoded = {
    path: string
    description?: string
    hidden?: boolean
  }

  export type ConfigShellOption = {
    path: string
    name: string
    acceptable: boolean
  }

  export type ConfigUpdated = _Event1<"config.updated", unknown>

  export type ConfigWarmingEncoded = {
    prompt?: string
    interval?: "auto" | string
    duration?: string
  }

  export type ConfigWebSearchInfoEncoded = {
    provider: "random" | WebSearchID
  }

  export type ConfigWorktree = {
    directory: string
  }

  export type ConnectionCredentialInfo = {
    type: "credential"
    id: CredentialID
    label: string
    method: "key" | "oauth" | "external"
    status?: ConnectionStatus
    experimental?: {
      identity?: string
    }
  }

  export type ConnectionEnvInfo = {
    type: "env"
    name: string
    status?: ConnectionStatus
  }

  export type ConnectionInfo = ConnectionCredentialInfo | ConnectionEnvInfo

  export type ConnectionStatus = {
    status: "needs_auth"
    message: string
    url?: string
  }

  export type ContextAssembled = _Event1<"context.assembled", {
    sessionID?: SessionID
    runID?: OrchestrationRunID
    mode: OrchestrationExecutiveMode
    totalTokens: number
    budgetTokens: number
    retrievedCount: number
    maskedCount: number
    deduplicatedCount: number
    conflictsCount: number
    exceededSoftTarget: boolean
    at: number
  }>

  export type ContextCompacted = _Event1<"context.compacted", {
    sessionID?: SessionID
    runID?: OrchestrationRunID
    capsuleID: string
    tokensBefore: number
    tokensAfter: number
    restoredRequirements: number
    at: number
  }>

  export type ContextConflict = _Event1<"context.conflict", {
    sessionID?: SessionID
    runID?: OrchestrationRunID
    conflictCount: number
    detail: string
    at: number
  }>

  export type ContextFilesCorrectResult = {
    ok: boolean
    written?: string
    conflict?: string
    mission?: ContextFilesMission
  }

  export type ContextFilesEntry = {
    handle: string
    section: string
    text: string
    provenance: string
    validity: ContextFilesValidity
    pinned: boolean
    observedAt?: number | "Infinity" | "-Infinity" | "NaN"
  }

  export type ContextFilesFileInfo = {
    name: ContextFilesFileName
    scope: ContextFilesScopeKind
    sessionID: string
    version: string
    ref: string
    format: "markdown" | "json"
    sections: string[]
    sources: string[]
    entries: number | "Infinity" | "-Infinity" | "NaN"
    tokens: number | "Infinity" | "-Infinity" | "NaN"
  }

  export type ContextFilesFileName = "mission.md" | "requirements.md" | "plan.json" | "progress.md" | "decisions.md" | "assumptions.md" | "research.md" | "patterns.md" | "findings.md" | "failures.md" | "handoff.md" | "verification.json" | "artifacts.json" | "checkpoint.json"

  export type ContextFilesImpact = {
    requirements: string[]
    tasks: string[]
    evidence: string[]
    artifacts: string[]
    projections: ContextFilesFileName[]
  }

  export type ContextFilesInspector = {
    sessionID: string
    scope: ContextFilesScopeKind
    revision: number | "Infinity" | "-Infinity" | "NaN"
    files: ContextFilesFileInfo[]
    loaded: ContextFilesInspectorItem[]
    referenced: ContextFilesInspectorItem[]
    available: ContextFilesInspectorItem[]
    outdated: ContextFilesInspectorItem[]
    pinned: ContextFilesInspectorItem[]
    unauthorized: ContextFilesInspectorItem[]
    fetch: string[]
  }

  export type ContextFilesInspectorItem = {
    handle: string
    kind: string
    title: string
    reason?: string
    tokens?: number | "Infinity" | "-Infinity" | "NaN"
  }

  export type ContextFilesMission = {
    sessionID: SessionID
    projectID: string
    revision: number | "Infinity" | "-Infinity" | "NaN"
    objective: string
    mode?: string
    requirements: ContextFilesRequirement[]
    assumptions: string[]
    amendment: string
    actor: "user" | "executive"
    changed: {
      added: string[]
      changed: string[]
      removed: string[]
      objective: boolean
    }
    impact: ContextFilesImpact
    time: number | "Infinity" | "-Infinity" | "NaN"
  }

  export type ContextFilesPin = {
    handle: string
    sessionID: string
    note?: string
    actor: string
    time: number | "Infinity" | "-Infinity" | "NaN"
  }

  export type ContextFilesReadResult = {
    file: ContextFilesFileInfo
    section?: string
    content: string
    entries: ContextFilesEntry[]
    truncated: boolean
    nextCursor?: string
    outdated: boolean
    requestedVersion?: string
    notice: string
  }

  export type ContextFilesRequirement = {
    id: string
    text: string
    source: "user" | "executive"
    revision: number | "Infinity" | "-Infinity" | "NaN"
  }

  export type ContextFilesReviseResult = {
    ok: boolean
    revision: number | "Infinity" | "-Infinity" | "NaN"
    conflict?: string
    mission?: ContextFilesMission
  }

  export type ContextFilesScopeKind = "session" | "agent"

  export type ContextFilesValidity = "current" | "verified" | "unverified" | "disputed" | "superseded" | "expired" | "invalidated"

  export type ContextTransferred = _Event1<"context.transferred", {
    sessionID?: SessionID
    runID?: OrchestrationRunID
    kind: string
    fromActor: string
    toActor: string
    unloadedSkills: string[]
    at: number
  }>

  export type ControlActiveGrant = {
    mission: string
    authorizations: number
    grants: number
    expiresAt: number
  }

  export type ControlAuditCheck = {
    ok: boolean
    entries: number | "Infinity" | "-Infinity" | "NaN"
    brokenAt?: number | "Infinity" | "-Infinity" | "NaN"
    problem?: string
  }

  export type ControlAuditEntry = {
    sequence: number | "Infinity" | "-Infinity" | "NaN"
    at: number | "Infinity" | "-Infinity" | "NaN"
    action: string
    detail: string
    hash: string
  }

  export type ControlBackupChanged = _Event1<"control.backup.changed", {
    backupID: string
    status: string
  }>

  export type ControlBackupInfo = {
    id: string
    kind: ControlBackupKind
    status: ControlBackupStatus
    at: number | "Infinity" | "-Infinity" | "NaN"
    files: number | "Infinity" | "-Infinity" | "NaN"
    bytes: number | "Infinity" | "-Infinity" | "NaN"
    encrypted: boolean
    parts: string[]
    verifiedAt?: number | "Infinity" | "-Infinity" | "NaN"
    rehearsal?: ControlRehearsal
    problems: string[]
  }

  export type ControlBackupKind = "manual" | "nightly" | "pre_restore"

  export type ControlBackupStatus = "running" | "complete" | "failed" | "cancelled" | "corrupt"

  export type ControlConnectivity = {
    online: boolean
    offlineMode: boolean
    ollama: {
      reachable: boolean
      models: string[]
      url: string
    }
    checkedAt: number | "Infinity" | "-Infinity" | "NaN"
    blockers: string[]
    deferred: ControlDeferredWork[]
  }

  export type ControlConnectivityChanged = _Event1<"control.connectivity.changed", {
    online: boolean
    offlineMode: boolean
    ollama: boolean
  }>

  export type ControlDeferredStatus = "waiting" | "ready" | "confirmed" | "dropped"

  export type ControlDeferredWork = {
    id: string
    kind: string
    label: string
    createdAt: number | "Infinity" | "-Infinity" | "NaN"
    status: ControlDeferredStatus
  }

  export type ControlDenial = {
    time: string
    category: string
    operation: string
    path: string
    reason: string
    tool?: string
    sessionID?: string
  }

  export type ControlDiagnostics = {
    path: string
    at: number | "Infinity" | "-Infinity" | "NaN"
    files: string[]
  }

  export type ControlExportInfo = {
    id: string
    path: string
    at: number | "Infinity" | "-Infinity" | "NaN"
    projects: string[]
    parts: string[]
    rows: number | "Infinity" | "-Infinity" | "NaN"
    files: number | "Infinity" | "-Infinity" | "NaN"
  }

  export type ControlExportPart = "sessions" | "memory" | "knowledge" | "learning" | "artifacts" | "automations" | "config"

  export type ControlForgetPreview = {
    projectID: string
    tables: ControlForgetTable[]
    files: string[]
    indexes: string[]
    kept: string[]
  }

  export type ControlForgetTable = {
    table: string
    rows: number | "Infinity" | "-Infinity" | "NaN"
  }

  export type ControlHaltChanged = _Event1<"control.halt.changed", {
    halted: boolean
  }>

  export type ControlHaltState = {
    halted: boolean
    since?: number | "Infinity" | "-Infinity" | "NaN"
    reason?: string
  }

  export type ControlHealth = {
    at: number | "Infinity" | "-Infinity" | "NaN"
    items: ControlHealthItem[]
  }

  export type ControlHealthItem = {
    area: string
    status: "ok" | "warning" | "problem"
    summary: string
    details: string[]
  }

  export type ControlImportConflict = {
    table: string
    key: string
    kind: "same" | "different"
  }

  export type ControlImportPreview = {
    staging: string
    projects: string[]
    newRows: number | "Infinity" | "-Infinity" | "NaN"
    conflicts: ControlImportConflict[]
    tombstoned: string[]
    problems: string[]
  }

  export type ControlImportResult = {
    inserted: number | "Infinity" | "-Infinity" | "NaN"
    replaced: number | "Infinity" | "-Infinity" | "NaN"
    skipped: number | "Infinity" | "-Infinity" | "NaN"
    files: number | "Infinity" | "-Infinity" | "NaN"
  }

  export type ControlProtectedRoot = {
    category: string
    label: string
    path: string
    enforce: string
  }

  export type ControlRehearsal = {
    ok: boolean
    at: number | "Infinity" | "-Infinity" | "NaN"
    details: string[]
  }

  export type ControlRestorePlan = {
    id: string
    at: number | "Infinity" | "-Infinity" | "NaN"
    parts: string[]
    tombstoned: string[]
    pending: boolean
    safetyBackup?: string
  }

  export type ControlStopFinished = _Event1<"control.stop.finished", {
    reportID: string
    scope: string
    halted: boolean
    residual: number | "NaN" | "Infinity" | "-Infinity"
  }>

  export type ControlStopItem = {
    kind: string
    id: string
    label: string
    outcome: ControlStopOutcome
    detail: string
  }

  export type ControlStopOutcome = "stopped" | "paused" | "revoked" | "cancelled" | "uninterruptible" | "uncertain" | "failed"

  export type ControlStopReport = {
    id: string
    scope: ControlStopScope
    sessionID?: string
    reason: string
    startedAt: number | "Infinity" | "-Infinity" | "NaN"
    finishedAt: number | "Infinity" | "-Infinity" | "NaN"
    halted: boolean
    checkpoint?: string
    items: ControlStopItem[]
    residual: string[]
  }

  export type ControlStopScope = "session" | "global"

  export type ControlSystem = {
    at: number
    roots: ControlProtectedRoot[]
    denials: ControlDenial[]
    deniedTotal: number
    denialsProblem?: string
    grants: ControlActiveGrant[]
    confinedSessions: number
    sandbox: {
      available: boolean
      detail: string
    }
    resources: {
      rssBytes: number
      heapUsedBytes: number
      uptimeSeconds: number
      databaseBytes?: number
      platform: string
    }
  }

  export type ControlTombstone = {
    projectID: string
    at: number | "Infinity" | "-Infinity" | "NaN"
    rows: number | "Infinity" | "-Infinity" | "NaN"
  }

  export type CredentialEntry = {
    id: CredentialID
    integrationID: IntegrationID
    label: string
    active: boolean
    value: CredentialValue
  }

  export type CredentialExternal = {
    type: "external"
    methodID: IntegrationMethodID
    metadata?: Record<string, unknown>
  }

  export type CredentialID = string

  export type CredentialKey = {
    type: "key"
    key: string
    metadata?: Record<string, unknown>
  }

  export type CredentialOAuth = {
    type: "oauth"
    methodID: IntegrationMethodID
    refresh: string
    access: string
    expires: number
    metadata?: Record<string, unknown>
  }

  export type CredentialSwitched = _Event1<"credential.switched", {
    integrationID: IntegrationID
    credentialID: CredentialID | null
  }>

  export type CredentialUpdated = _Event1<"credential.updated", {
    integrationID: IntegrationID
    credentialID: CredentialID
  }>

  export type CredentialValue = CredentialOAuth | CredentialKey | CredentialExternal

  export type EventID = string

  export type EventSeq = number

  export type EventVersionEncodedC3ea984aceae = 2

  export type EventVersionEncodedC77c5abcb68d = 1

  export type EvolutionCandidateComparison = {
    first: string
    second: string
    categories: Array<{
      category: EvolutionVerificationCategory
      first: string
      second: string
    }>
    onlyFirst: string[]
    onlySecond: string[]
    both: string[]
  }

  export type EvolutionCandidatePaths = {
    root: string
    source: string
    build: string
    bin: string
    runtime: string
    config: string
    flags: string
    database: string
    fixtures: string
    logs: string
    cache: string
    tmp: string
    ipc: string
    browser: string
    home: string
    gitDir?: string
  }

  export type EvolutionChangedFile = {
    status: string
    file: string
  }

  export type EvolutionChanges = {
    base: string
    head: string
    files: EvolutionChangedFile[]
    stat: string
    diff: string
    truncated: boolean
  }

  export type EvolutionCheckpoint = {
    id: string
    label: string
    head: string
    modified: string[]
    untracked: string[]
    timeCreated: number
  }

  export type EvolutionCommandEvidence = {
    command: string
    cwd: string
    exit: number | "Infinity" | "-Infinity" | "NaN"
    durationMs: number
    output: string
    commit?: string
  }

  export type EvolutionContract = {
    objective: string
    kind: EvolutionRequestKind
    request: string
    scope: string[]
    requirements: string[]
    preserve: string[]
    affectedComponents: string[]
    acceptanceCriteria: string[]
    verification: string[]
    migration: string[]
    securityBoundaries: string[]
    constraints: string[]
    clarifications: string[]
  }

  export type EvolutionDiagnostic = {
    check: string
    ok: boolean
    detail: string
    remedy?: string
  }

  export type EvolutionHistoryEntry = {
    manifest: EvolutionReleaseManifest
    intact: boolean
  }

  export type EvolutionMigrationCompatibility = {
    id: string
    kind: "expand" | "contract" | "imperative" | "unknown"
    reason: string
  }

  export type EvolutionMission = {
    id: string
    projectID: string
    status: EvolutionMissionStatus
    revision: number
    branch: string
    base?: string
    contract: EvolutionContract
    pins?: EvolutionPins
    snapshot?: EvolutionSnapshotSummary
    candidate?: EvolutionCandidatePaths
    operationID?: string
    developmentSessionID?: string
    runtime?: EvolutionRuntime
    contractRevision?: number
    reason?: string
    authorizedAt?: number
    authorizationExpiresAt?: number
    timeCreated: number
    timeUpdated: number
  }

  export type EvolutionMissionChanged = _Event1<"evolution.mission.changed", {
    missionID: string
    status: EvolutionMissionStatus
    revision: number
  }>

  export type EvolutionMissionStatus = "draft" | "authorized" | "snapshotting" | "preparing" | "candidate_ready" | "developing" | "paused" | "blocked" | "awaiting_approval" | "promoting" | "promoted" | "cancelled" | "quarantined" | "failed"

  export type EvolutionPins = {
    commit: string
    branch?: string
    executable: string
    executableHash: string
    harnessVersion: string
    keelHash?: string
    schemaVersion: string
    protocolVersion: string
    subsystems: Record<string, string>
  }

  export type EvolutionRelease = {
    id: string
    missionID: string
    status: EvolutionReleaseStatus
    approval: EvolutionReleaseApproval
    base: string
    mergedCommit?: string
    mergedTree?: string
    mode?: "supervisor" | "checkout" | "direct"
    gates: EvolutionVerificationCheck[]
    health: EvolutionVerificationCheck[]
    blockers: string[]
    checkpoint?: string
    sessionRevisions?: Array<{
      id: string
      updated: number
    }>
    journal?: string[]
    reconciliations: number
    rollbackOf?: string
    restoreConfig?: boolean
    progress: EvolutionReleaseStep[]
    reason?: string
    timeCreated: number
    timeUpdated: number
  }

  export type EvolutionReleaseApproval = {
    candidateCommit: string
    candidateTree: string
    targetBranch: string
    expectedBase: string
    buildHash: string
    migrationPlan: string[]
    operation: "merge_and_activate" | "rollback"
    configChoice?: {
      restore: boolean
      current: Record<string, string>
    }
    digest: string
    approvedAt: number
  }

  export type EvolutionReleaseChanged = _Event1<"evolution.release.changed", {
    releaseID: string
    missionID: string
    status: string
    operation: string
  }>

  export type EvolutionReleaseManifest = {
    id: string
    missionID: string
    sourceCommit: string
    sourceTree: string
    executable: {
      kind: "source" | "none"
      folder: string
      entry: string
      hash: string
    }
    assets: {
      files: number
      hash: string
    }
    provenance: {
      candidateCommit: string
      base: string
      approvedAt: number
      builder: Record<string, string>
      gatesDigest: string
    }
    dependencies: {
      lockHash: string
      packages: Record<string, string>
      inventoryHash?: string
    }
    protocolHash: string
    schemaVersion: string
    migrations: string[]
    config: Record<string, string>
    gates: EvolutionVerificationCheck[]
    health: EvolutionVerificationCheck[]
    activations: Array<{
      at: number
      action: "activated" | "rolled_back_to" | "superseded" | "rolled_back_from"
      detail: string
    }>
    status: "current" | "retained" | "pruned"
    signature: string
  }

  export type EvolutionReleasePreview = {
    missionID: string
    candidateCommit: string
    candidateTree: string
    targetBranch: string
    expectedBase: string
    migrationPlan: string[]
    changedFiles: string[]
    refusals: string[]
  }

  export type EvolutionReleaseStatus = "approved" | "merging" | "building" | "verifying" | "reconciling" | "waiting_safe_point" | "activating" | "pending_restart" | "activated" | "healthy" | "blocked" | "invalidated" | "failed" | "restoring" | "restored"

  export type EvolutionReleaseStep = {
    step: string
    at: number
    detail: string
  }

  export type EvolutionRequestKind = "bug_fix" | "feature" | "command_improvement" | "keel_upgrade" | "model_provider" | "orchestration_accuracy" | "dependency_upgrade" | "integration_repair" | "frontend_responsiveness" | "terminal_screen" | "memory_context" | "database_backend" | "verification_recovery" | "other"

  export type EvolutionRollbackPreview = {
    releaseID: string
    sourceCommit: string
    compatible: boolean
    problems: string[]
    newerMigrations: EvolutionMigrationCompatibility[]
    configConflicts: string[]
  }

  export type EvolutionRuntime = {
    ptyID: string
    sessionID: string
    startedAt: number
    credentials: string[]
    exitCode?: number | "Infinity" | "-Infinity" | "NaN"
    endedAt?: number
    stopped?: boolean
  }

  export type EvolutionRuntimeStatus = {
    state: "not_launched" | "running" | "exited" | "stopped" | "gone"
    runtime?: EvolutionRuntime
    exitCode?: number | "Infinity" | "-Infinity" | "NaN"
    log: string
  }

  export type EvolutionSnapshotSummary = {
    id: string
    folder: string
    commit: string
    dirtyFiles: number
    untrackedFiles: number
    restorable: boolean
    problems: string[]
    timeCreated: number
  }

  export type EvolutionStep = {
    missionID: string
    name: EvolutionStepName
    index: number
    status: EvolutionStepStatus
    attempts: number
    summary?: string
    evidence: EvolutionCommandEvidence[]
    contractRevision: number
    timeUpdated: number
  }

  export type EvolutionStepChanged = _Event1<"evolution.step.changed", {
    missionID: string
    name: EvolutionStepName
    status: EvolutionStepStatus
  }>

  export type EvolutionStepName = "inspect" | "discover_patterns" | "identify_contracts" | "baseline" | "failing_tests" | "select_specialists" | "strategy" | "modify_source" | "build" | "focused_tests" | "diagnose" | "change_strategy" | "integration_checks" | "launch_candidate" | "live_acceptance" | "independent_review" | "repair_findings" | "reverify" | "release_evidence" | "await_approval"

  export type EvolutionStepStatus = "pending" | "running" | "passed" | "failed" | "skipped" | "invalidated" | "blocked"

  export type EvolutionSyncPreview = {
    branch: string
    source: string
    current: string
    proposed: string
    upToDate: boolean
    ahead: number
    behind: number
    modified: string[]
    untracked: string[]
    conflicting: string[]
    incoming: string[]
    effects: Record<string, string>
  }

  export type EvolutionSyncResult = {
    mission: EvolutionMission
    ok: boolean
    head: string
    checkpoint: string
    message: string
    conflicts: string[]
  }

  export type EvolutionSyncStrategy = "reset" | "merge" | "rebase"

  export type EvolutionVerificationCategory = "typecheck" | "tests" | "regression" | "build" | "dependencies" | "terminal" | "connectivity" | "acceptance" | "adversarial" | "security" | "protected_roots" | "sandbox" | "migration" | "sessions" | "protocol" | "performance" | "review" | "test_integrity" | "mutation" | "supply_chain"

  export type EvolutionVerificationCheck = {
    category: EvolutionVerificationCategory
    status: "passed" | "failed" | "warning" | "skipped"
    summary: string
    details: string[]
    evidence: EvolutionCommandEvidence[]
  }

  export type EvolutionVerificationReport = {
    missionID: string
    commit: string
    tree: string
    base: string
    contractRevision: number
    buildHash: string
    environment: Record<string, string>
    status: "running" | "passed" | "failed"
    checks: EvolutionVerificationCheck[]
    startedAt: number
    finishedAt?: number
    fresh?: boolean
  }

  export type ExecutiveContractRevised = _Event1<"executive.contract.revised", {
    sessionID?: SessionID
    runID?: OrchestrationRunID
    revision: OrchestrationRevision
    amendment: string
    mode: OrchestrationExecutiveMode
    affectedTasks: string[]
    invalidatedArtifacts: string[]
    at: number
  }>

  export type ExecutiveDecided = _Event1<"executive.decided", {
    sessionID?: SessionID
    runID?: OrchestrationRunID
    decisionID: OrchestrationExecutiveDecisionID
    mode: OrchestrationExecutiveMode
    previousMode?: OrchestrationExecutiveMode
    revision: OrchestrationRevision
    objective: string
    reason: string
    at: number
  }>

  export type ExperimentalJobUpdated = _Event1<"experimental.job.updated", {
    info: JobInfo
  }>

  export type ExperimentalMcpEvent = _Event1<"experimental.mcp.event", {
    id: string
    server: string
    name: string
    eventId: string
    timestamp: string
    data: unknown
    cursor: string | null
    truncated?: boolean | null
  }>

  export type ExperimentalPushUpdated = _Event1<"experimental.push.updated", unknown>

  export type ExperimentalSpaceDeleted = _Event1<"experimental.space.deleted", {
    space: SpaceName
    key: SpaceKey
    revision: SpaceRevision
  }>

  export type ExperimentalSpaceResync = _Event1<"experimental.space.resync", {
    space: SpaceName
  }>

  export type ExperimentalSpaceUpdated = _Event1<"experimental.space.updated", {
    space: SpaceName
    key: SpaceKey
    value: SpaceValue
    revision: SpaceRevision
  }>

  export type FileDiffInfo = {
    file: string
    patch: string
    additions: number
    deletions: number
    status: "added" | "deleted" | "modified"
    more?: true
  }

  export type FileSystemEntry = {
    path: RelativePath
    type: "file" | "directory"
  }

  export type FileSystemWrite = {
    path: AbsolutePath
  }

  export type FilesystemChanged = _Event1<"filesystem.changed", {
    file: string
    event: "add" | "change" | "unlink"
  }>

  export type FindCandidate = {
    kind: "skill" | "mcp" | "plugin" | "theme" | "agent" | "command" | "library"
    name: string
    description: string
    source: "mcp-registry" | "github" | "npm" | "skills-sh" | "smithery" | "claude-marketplace" | "awesome-list" | "local"
    sourceUrl: string
    version?: string | null
    stars?: number | "Infinity" | "-Infinity" | "NaN" | null
    license?: string | null
    lastPush?: string | null
    archived: boolean
    installSpec: string
    mcp?: {
      package?: {
        type: string
        identifier: string
        version?: string | null
      } | null
      remote?: {
        type: string
        url: string
      } | null
      environment: string[]
    } | null
    mcpPlan?: {
      name: string
      config: {
        type: "local" | "remote"
        command?: string[] | null
        url?: string | null
      }
      environment: string[]
    } | null
  }

  export type FindCard = {
    id: string
    kind: "skill" | "mcp" | "plugin"
    name: string
    source: string
    sourceUrl: string
    plan: {
      type: "skill"
      commit: string
      sha256: string
      bytes: number | "Infinity" | "-Infinity" | "NaN"
      files: string[]
      digest: string
      version?: string | null
      runtime?: "python" | "node" | null
    } | {
      type: "mcp"
      config: {
        type: "local" | "remote"
        command?: string[] | null
        url?: string | null
      }
      environment: string[]
    } | {
      type: "plugin"
      spec: string
    }
    findings: FindFinding[]
    tokens: number | "Infinity" | "-Infinity" | "NaN"
    blocked: boolean
    notes: string[]
  }

  export type FindFinding = {
    severity: "block" | "warn"
    kind: string
    detail: string
  }

  export type FindInstalled = {
    kind: "skill" | "mcp" | "plugin"
    name: string
    path: string
    at: number | "Infinity" | "-Infinity" | "NaN"
    by: string
    sourceUrl?: string | null
  }

  export type FindOutcome = {
    source: string
    ok: boolean
    error?: string | null
    rateLimited?: boolean | null
    fromCache: boolean
    stale: boolean
  }

  export type FindPlaced = {
    id: string
    kind: "skill" | "mcp" | "plugin"
    name: string
    path: string
  }

  export type FindResult = {
    candidates: FindCandidate[]
    outcomes: FindOutcome[]
  }

  export type FindTryOutcome = {
    ok: boolean
    tools: string[]
    detail: string
  }

  export type FindUpdateReport = {
    kind: "skill" | "mcp" | "plugin"
    name: string
    status: "current" | "newer" | "unknown"
    detail: string
  }

  export type FormAnswer = Record<string, FormValue>

  export type FormAnswer1 = Record<string, FormValue1>

  export type FormBooleanField = {
    key: string
    title?: string
    description?: string
    required?: boolean
    hidden?: boolean
    when?: FormWhen[]
    type: "boolean"
    default?: boolean
  }

  export type FormBooleanField1 = {
    key: string
    title?: string
    description?: string
    required?: boolean
    hidden?: boolean
    when?: FormWhen1[]
    type: "boolean"
    default?: boolean
  }

  export type FormCancelled = _Event1<"form.cancelled", {
    id: FormID
    sessionID: string
  }>

  export type FormCreated = _Event1<"form.created", {
    form: FormInfo1
  }>

  export type FormDetail = {
    id: FormID
    sessionID: string
    title: string
    metadata?: FormMetadata
    fields: FormFields
    state: FormState
  }

  export type FormExternalField = {
    key: string
    type: "external"
    url: string
    title?: string
    description?: string
  }

  export type FormField = FormStringField | FormNumberField | FormIntegerField | FormBooleanField | FormMultiselectField | FormExternalField

  export type FormField1 = FormStringField1 | FormNumberField1 | FormIntegerField1 | FormBooleanField1 | FormMultiselectField1 | FormExternalField

  export type FormFields = [FormField, ...FormField[]]

  export type FormFields1 = [FormField1, ...FormField1[]]

  export type FormID = string

  export type FormInfo = {
    id: FormID
    sessionID: string
    title: string
    metadata?: FormMetadata
    fields: FormFields
  }

  export type FormInfo1 = {
    id: FormID
    sessionID: string
    title: string
    metadata?: FormMetadata
    fields: FormFields1
  }

  export type FormIntegerField = {
    key: string
    title?: string
    description?: string
    required?: boolean
    hidden?: boolean
    when?: FormWhen[]
    type: "integer"
    minimum?: number | "Infinity" | "-Infinity" | "NaN"
    maximum?: number | "Infinity" | "-Infinity" | "NaN"
    default?: number | "Infinity" | "-Infinity" | "NaN"
  }

  export type FormIntegerField1 = {
    key: string
    title?: string
    description?: string
    required?: boolean
    hidden?: boolean
    when?: FormWhen1[]
    type: "integer"
    minimum?: number | "NaN" | "Infinity" | "-Infinity"
    maximum?: number | "NaN" | "Infinity" | "-Infinity"
    default?: number | "NaN" | "Infinity" | "-Infinity"
  }

  export type FormMetadata = Record<string, unknown>

  export type FormMultiselectField = {
    key: string
    title?: string
    description?: string
    required?: boolean
    hidden?: boolean
    when?: FormWhen[]
    type: "multiselect"
    options: FormOption[]
    minItems?: number
    maxItems?: number
    custom?: boolean
    default?: string[]
  }

  export type FormMultiselectField1 = {
    key: string
    title?: string
    description?: string
    required?: boolean
    hidden?: boolean
    when?: FormWhen1[]
    type: "multiselect"
    options: FormOption[]
    minItems?: number
    maxItems?: number
    custom?: boolean
    default?: string[]
  }

  export type FormNumberField = {
    key: string
    title?: string
    description?: string
    required?: boolean
    hidden?: boolean
    when?: FormWhen[]
    type: "number"
    minimum?: number | "Infinity" | "-Infinity" | "NaN"
    maximum?: number | "Infinity" | "-Infinity" | "NaN"
    default?: number | "Infinity" | "-Infinity" | "NaN"
  }

  export type FormNumberField1 = {
    key: string
    title?: string
    description?: string
    required?: boolean
    hidden?: boolean
    when?: FormWhen1[]
    type: "number"
    minimum?: number | "NaN" | "Infinity" | "-Infinity"
    maximum?: number | "NaN" | "Infinity" | "-Infinity"
    default?: number | "NaN" | "Infinity" | "-Infinity"
  }

  export type FormOption = {
    value: string
    label: string
    description?: string
  }

  export type FormReplied = _Event1<"form.replied", {
    id: FormID
    sessionID: string
    answer: FormAnswer1
  }>

  export type FormState = {
    status: "pending"
  } | {
    status: "answered"
    answer: FormAnswer
  } | {
    status: "cancelled"
    message?: string
  }

  export type FormStringField = {
    key: string
    title?: string
    description?: string
    required?: boolean
    hidden?: boolean
    when?: FormWhen[]
    type: "string"
    format?: "email" | "uri" | "date" | "date-time"
    minLength?: number
    maxLength?: number
    pattern?: string
    placeholder?: string
    default?: string
    options?: FormOption[]
    custom?: boolean
  }

  export type FormStringField1 = {
    key: string
    title?: string
    description?: string
    required?: boolean
    hidden?: boolean
    when?: FormWhen1[]
    type: "string"
    format?: "email" | "uri" | "date" | "date-time"
    minLength?: number
    maxLength?: number
    pattern?: string
    placeholder?: string
    default?: string
    options?: FormOption[]
    custom?: boolean
  }

  export type FormValue = string | number | "Infinity" | "-Infinity" | "NaN" | boolean | string[]

  export type FormValue1 = string | number | "NaN" | "Infinity" | "-Infinity" | boolean | string[]

  export type FormWhen = {
    key: string
    op: "eq" | "neq"
    value: string | number | "Infinity" | "-Infinity" | "NaN" | boolean
  }

  export type FormWhen1 = {
    key: string
    op: "eq" | "neq"
    value: string | number | "NaN" | "Infinity" | "-Infinity" | boolean
  }

  export type GatewayAccount = {
    id: string
    provider: string
    name: string
    method: string
    active: boolean
    status: string
    problem?: string
    plan?: string
    checkedAt?: string
  }

  export type GatewayConnectable = {
    id: string
    name: string
    method: "signin" | "key" | "session" | "server"
    free: boolean
    website?: string
    importable: boolean
  }

  export type GatewayQuota = {
    account: string
    window: string
    remainingPct: number
    resetAt?: string
  }

  export type GatewayResult = {
    ok: boolean
    message: string
  }

  export type GatewaySignIn = {
    ok: boolean
    message: string
    attempt?: string
    url?: string
    code?: string
    mode?: "wait" | "paste"
  }

  export type GatewaySignInState = {
    status: "pending" | "complete" | "failed"
    message: string
  }

  export type GatewayStatus = {
    state: "missing" | "stopped" | "running" | "remote" | "conflict"
    url: string
    version?: string
    tested: string
    managed: boolean
    kept: boolean
    exposed: boolean
    keySaved: boolean
    manageable: boolean
    problem?: string
    task?: GatewayTask
    accounts: GatewayAccount[]
    connectable: GatewayConnectable[]
    models: number
  }

  export type GatewayTask = {
    running: boolean
    step: string
    error?: string
  }

  export type GatewayUsage = {
    days: number
    total: GatewayUsageRow
    fallbacks: number
    providers: GatewayUsageRow[]
    accounts: GatewayUsageRow[]
    models: GatewayUsageRow[]
    quotas: GatewayQuota[]
  }

  export type GatewayUsageRow = {
    name: string
    requests: number
    tokens: number
    cost: number
    latencyMs?: number
    successPct?: number
  }

  export type GenerateChoiceAnswer = {
    type: "choice"
    name: string
    choice: GenerateChoiceValue
    probabilities: Array<{
      value: GenerateChoiceValue
      probability: number
    }>
    confidence: number
  }

  /** Pick one value from a fixed set */
  export type GenerateChoiceQuestion = {
    type: "choice"
    name: string
    instructions: string
    choices: Array<{
      value: GenerateChoiceValue
      description?: string
    }>
  }

  /** Choice values are typed: true and "true" are different values */
  export type GenerateChoiceValue = string | boolean

  export type GenerateDecisionAnswer = GeneratePredicateAnswer | GenerateChoiceAnswer | GenerateScoreAnswer | GenerateErrorAnswer

  export type GenerateDecisionFilePart = {
    type: "file"
    data: PromptBase64
    mime: string
    name?: string
  }

  export type GenerateDecisionJsonPart = {
    type: "json"
    value: unknown
  }

  export type GenerateDecisionPart = GenerateDecisionTextPart | GenerateDecisionJsonPart | GenerateDecisionFilePart

  export type GenerateDecisionQuestion = GeneratePredicateQuestion | GenerateChoiceQuestion | GenerateScoreQuestion

  export type GenerateDecisionResult = {
    answers: GenerateDecisionAnswer[]
    cost?: MoneyUSD
    tokens?: GenerateUsage
    native?: GenerateNative
  }

  export type GenerateDecisionTextPart = {
    type: "text"
    text: string
  }

  /** This one question has no answer; the other answers still came back */
  export type GenerateErrorAnswer = {
    type: "error"
    name: string
    reason: string
    message?: string
  }

  export type GenerateFile = {
    data: PromptBase64
    mime: string
    name?: string
  }

  /** Aspect ratio as width:height, for example 16:9 */
  export type GenerateImageAspect = string

  export type GenerateImageFile = {
    data: PromptBase64
    mime: string
    name?: string
  }

  export type GenerateImageOutput = {
    type: "image"
    data: PromptBase64
    mime: string
    name?: string
  }

  /** Size tier such as 1K, 2K or 4K; 1K is about as many pixels as 1024x1024 at the requested aspect */
  export type GenerateImageResolution = "1K" | "2K" | "4K" | string

  export type GenerateImageResult = {
    images: GenerateImageOutput[]
    cost?: MoneyUSD
    tokens?: GenerateUsage
    native?: GenerateNative
    warnings?: string[]
  }

  /** Provider-specific data the shared fields do not cover */
  export type GenerateNative = Record<string, unknown>

  export type GeneratePredicateAnswer = {
    type: "predicate"
    name: string
    probability: number
  }

  /** The probability that a statement is true */
  export type GeneratePredicateQuestion = {
    type: "predicate"
    name: string
    instructions: string
    criteria?: {
      true?: string
      false?: string
    }
  }

  export type GenerateScoreAnswer = {
    type: "score"
    name: string
    score: number
    probabilities: Array<{
      value: number
      label: string
      probability: number
    }>
    confidence: number
  }

  /** Place the input on ordered levels, lowest first */
  export type GenerateScoreQuestion = {
    type: "score"
    name: string
    instructions: string
    levels: Array<{
      label: string
      description?: string
    }>
  }

  export type GenerateTranscriptionResult = {
    text: string
    language?: string
    duration?: number
    segments?: GenerateTranscriptionTiming[]
    words?: GenerateTranscriptionTiming[]
    cost?: MoneyUSD
    tokens?: GenerateUsage
    native?: GenerateNative
  }

  export type GenerateTranscriptionTiming = {
    text: string
    startSeconds: number
    endSeconds: number
  }

  /** Token counts, when the provider reports them */
  export type GenerateUsage = {
    input?: number
    output?: number
  }

  /** Aspect ratio as width:height, or auto to follow the start image */
  export type GenerateVideoAspect = GenerateImageAspect | "auto"

  export type GenerateVideoCompleted = {
    id: GenerateVideoID
    status: "completed"
    blobs: BlobInfo[]
  }

  export type GenerateVideoError = {
    id: GenerateVideoID
    status: "error"
    error: string
    reason: GenerateVideoErrorReason
  }

  /** failed: the provider failed the job. cancelled: the provider cancelled it. expired: the provider expired it. unknown: the provider gave no result in time */
  export type GenerateVideoErrorReason = "failed" | "cancelled" | "expired" | "unknown"

  export type GenerateVideoID = string

  export type GenerateVideoJob = GenerateVideoRunning | GenerateVideoCompleted | GenerateVideoError

  export type GenerateVideoResolution = "480p" | "720p" | "1080p" | "4k" | string

  export type GenerateVideoRunning = {
    id: GenerateVideoID
    status: "running"
  }

  export type HarnessActionDecided = _Event1<"harness.action.decided", {
    identity: HarnessIdentityInfo
    action: string
    resource: string
    decision: "allow" | "ask" | "deny"
    reason: string
  }>

  export type HarnessAutomationRan = _Event1<"harness.automation.ran", {
    identity: HarnessIdentityInfo
    automationID: string
    outcome: "completed" | "failed" | "skipped"
  }>

  export type HarnessBudgetThreshold = _Event1<"harness.budget.threshold", {
    identity: HarnessIdentityInfo
    scope: "session" | "chain" | "person"
    unit?: "usd" | "tokens"
    used: number
    limit: number
    percent: number
  }>

  export type HarnessChangeRecorded = _Event1<"harness.change.recorded", {
    identity: HarnessIdentityInfo
    tool: string
    paths: string[]
    changeID: string
  }>

  export type HarnessIdentityChainID = string

  export type HarnessIdentityInfo = {
    person: HarnessIdentityPersonID
    chain: HarnessIdentityChainID
    sessionID: SessionID
    runID?: OrchestrationRunID
    nodeID?: string
    keelTask?: string
    skills?: string[]
  }

  export type HarnessIdentityPersonID = string

  export type HarnessLaptopControl = _Event1<"harness.laptop.control", {
    identity: HarnessIdentityInfo
    state: "started" | "stopped"
    device?: string
  }>

  export type HarnessSkillAdmitted = _Event1<"harness.skill.admitted", {
    person: HarnessIdentityPersonID
    name: string
    hash: string
  }>

  export type HarnessSkillLoaded = _Event1<"harness.skill.loaded", {
    identity: HarnessIdentityInfo
    name: string
    hash: string
  }>

  export type HarnessSnapshotAsk = {
    id: string
    sessionID: string
    kind: "permission" | "form" | "block"
    question: string
    consequence?: string
    choices: HarnessSnapshotChoice[]
    since: number
    expires?: number
  }

  export type HarnessSnapshotChild = {
    sessionID: SessionID
    runID: OrchestrationRunID
    nodeID: OrchestrationNodeIDEncoded
    role: "worker" | "lead" | "verifier"
    state: "running" | "passed" | "failed" | "escalated" | "finished" | "stopped"
  }

  export type HarnessSnapshotChoice = {
    id: string
    label: string
  }

  export type HarnessSnapshotInfo = {
    sessionID: SessionID
    revision: number
    updated: number
    status: HarnessSnapshotStatus
    activity: {
      steps: number
      lastStepAt?: number
      lastFinish?: string
      lastError?: string
    }
    children: HarnessSnapshotChild[]
    progress: {
      open: number
      satisfied: number
      waived: number
      parts: HarnessSnapshotPart[]
    }
    context: TokenUsageInfo
    cost: {
      usd: number
      unpricedTokens?: number
      children?: {
        sessions: number
        usd: number
        unpricedTokens?: number
      }
      budget?: {
        scope: "session" | "chain" | "person"
        unit?: "usd" | "tokens"
        used: number
        limit: number
        percent: number
      }
    }
    checkpoint?: {
      at: number
      reason: "auto" | "manual"
    }
    asks: HarnessSnapshotAsk[]
    route?: OrchestrationRoute
  }

  export type HarnessSnapshotPart = {
    id: string
    text?: string
    status: "open" | "satisfied" | "waived"
    evidence?: string
  }

  export type HarnessSnapshotStatus = "idle" | "busy" | "retry" | "error"

  export type HarnessUpdated = _Event1<"harness.updated", {
    identity: HarnessIdentityInfo
    revision: number
  }>

  export type HarnessVerdictRecorded = _Event1<"harness.verdict.recorded", {
    identity: HarnessIdentityInfo
    pass: boolean
    findings: number
  }>

  export type HarnessVersionRecorded = _Event1<"harness.version.recorded", {
    person: HarnessIdentityPersonID
    sessionID?: SessionID
    versionID: string
    parent?: string
    kind: "code" | "skill" | "mcp" | "plugin" | "config" | "flag" | "rollback"
    summary: string
  }>

  export type InstallationUpdateAvailable = _Event1<"installation.update-available", {
    version: string
  }>

  export type InstallationUpdated = _Event1<"installation.updated", {
    version: string
  }>

  export type InstructionEntryInfo = {
    key: InstructionEntryKey
    value: unknown
  }

  /** Instruction entry key (lowercase alphanumerics plus . _ -) */
  export type InstructionEntryKey = string

  export type InstructionEntrySnapshot = Array<{
    key: InstructionEntryKey
    value: unknown
    removed: boolean
  }>

  export type InstructionHash = string

  export type IntegrationAttemptEncoded = {
    attemptID: IntegrationAttemptID
    url: string
    instructions: string
    mode: "auto" | "code"
    paste?: true
    notice?: string
    time: {
      created: number | "Infinity" | "-Infinity" | "NaN"
      expires: number | "Infinity" | "-Infinity" | "NaN"
    }
  }

  export type IntegrationAttemptID = string

  export type IntegrationAttemptStatus = {
    status: "pending"
    time: {
      created: number | "Infinity" | "-Infinity" | "NaN"
      expires: number | "Infinity" | "-Infinity" | "NaN"
    }
  } | {
    status: "complete"
    time: {
      created: number | "Infinity" | "-Infinity" | "NaN"
      expires: number | "Infinity" | "-Infinity" | "NaN"
    }
  } | {
    status: "failed"
    message: string
    time: {
      created: number | "Infinity" | "-Infinity" | "NaN"
      expires: number | "Infinity" | "-Infinity" | "NaN"
    }
  } | {
    status: "expired"
    time: {
      created: number | "Infinity" | "-Infinity" | "NaN"
      expires: number | "Infinity" | "-Infinity" | "NaN"
    }
  }

  export type IntegrationCommandAttempt = {
    attemptID: IntegrationAttemptID
    time: {
      created: number | "Infinity" | "-Infinity" | "NaN"
      expires: number | "Infinity" | "-Infinity" | "NaN"
    }
  }

  export type IntegrationCommandAttemptStatus = {
    status: "pending"
    message?: string
    time: {
      created: number | "Infinity" | "-Infinity" | "NaN"
      expires: number | "Infinity" | "-Infinity" | "NaN"
    }
  } | {
    status: "complete"
    time: {
      created: number | "Infinity" | "-Infinity" | "NaN"
      expires: number | "Infinity" | "-Infinity" | "NaN"
    }
  } | {
    status: "failed"
    message: string
    time: {
      created: number | "Infinity" | "-Infinity" | "NaN"
      expires: number | "Infinity" | "-Infinity" | "NaN"
    }
  } | {
    status: "expired"
    time: {
      created: number | "Infinity" | "-Infinity" | "NaN"
      expires: number | "Infinity" | "-Infinity" | "NaN"
    }
  }

  export type IntegrationCommandMethod = {
    id: IntegrationMethodID
    type: "command"
    label: string
    command: string[]
  }

  export type IntegrationEnvMethod = {
    type: "env"
    names: string[]
  }

  export type IntegrationExternalMethod = {
    id: IntegrationMethodID
    type: "external"
    label: string
    form?: FormFields
  }

  export type IntegrationID = string

  export type IntegrationInfo = {
    id: IntegrationID
    name: string
    metadata?: Record<string, unknown>
    methods: IntegrationMethod[]
    connections: ConnectionInfo[]
    experimental?: {
      status?: ConnectionStatus
    }
  }

  export type IntegrationKeyMethod = {
    type: "key"
    label?: string
    form?: FormFields
  }

  export type IntegrationMethod = IntegrationOAuthMethod | IntegrationCommandMethod | IntegrationKeyMethod | IntegrationExternalMethod | IntegrationEnvMethod

  export type IntegrationMethodID = string

  export type IntegrationOAuthMethod = {
    id: IntegrationMethodID
    type: "oauth"
    label: string
    form?: FormFields
  }

  export type IntegrationUpdated = _Event1<"integration.updated", unknown>

  export type IntelligenceActionResult = {
    ok: boolean
    message: string
  }

  export type IntelligenceAppAccount = {
    id: string
    app: string
    provider: string
    status: "initiated" | "authorized" | "active" | "expired" | "failed" | "revoked"
    label?: string
    identity?: string
    workspace?: string
    verifiedAt?: number | "Infinity" | "-Infinity" | "NaN"
    error?: string
  }

  export type IntelligenceAppEntry = {
    id: string
    title: string
    category: string
    description?: string
    providers: IntelligenceAppProvider[]
    accounts: IntelligenceAppAccount[]
    detected?: {
      confidence: IntelligenceConfidence
      reason: string
    }
    state: "connected" | "needs-attention" | "available"
  }

  export type IntelligenceAppProvider = {
    app: string
    title: string
    provider: string
    method: string
    trust: string
    category?: string
    description?: string
  }

  export type IntelligenceAppResult = {
    ok: boolean
    message: string
    account?: IntelligenceAppAccount
    redirect?: string
  }

  export type IntelligenceAppRuntimeStatus = {
    installed: boolean
    running: boolean
    origin: string
    port: number | "Infinity" | "-Infinity" | "NaN"
    version?: string
    dataDir: string
    installDir: string
    systemdUnit?: string
    error?: string
  }

  export type IntelligenceConfidence = "confirmed" | "likely" | "possible"

  export type IntelligenceDrift = {
    added: string[]
    removed: string[]
    changedManifests: string[]
  }

  export type IntelligenceEvidence = {
    file: string
    detail: string
  }

  export type IntelligenceFinding = {
    id: string
    kind: string
    name: string
    confidence: IntelligenceConfidence
    detail?: string
    evidence: IntelligenceEvidence[]
  }

  export type IntelligenceGithubLoginResult = {
    ok: boolean
    status: "authorized" | "pending" | "failed"
    login?: string
    userCode?: string
    verificationUri?: string
    deviceCode?: string
    interval?: number | "Infinity" | "-Infinity" | "NaN"
    expiresIn?: number | "Infinity" | "-Infinity" | "NaN"
    message: string
  }

  export type IntelligenceGithubOverview = {
    auth: {
      ok: boolean
      login?: string
      error?: string
    }
    repo?: {
      name: string
      url: string
      defaultBranch?: string
      private: boolean
    }
    issues: Array<{
      number: number | "Infinity" | "-Infinity" | "NaN"
      title: string
      url: string
      labels: string[]
      updatedAt?: string
    }>
    pulls: Array<{
      number: number | "Infinity" | "-Infinity" | "NaN"
      title: string
      url: string
      branch: string
      draft: boolean
      author?: string
      verdict: string
      failing: string[]
    }>
    runs: Array<{
      id: number | "Infinity" | "-Infinity" | "NaN"
      name: string
      status: string
      conclusion?: string
      branch?: string
      url: string
    }>
    errors: string[]
  }

  export type IntelligenceModePreference = "auto" | "direct" | "specialized" | "orchestrated" | "quality_first"

  export type IntelligenceModeState = {
    preference: IntelligenceModePreference
    current?: string
    history: Array<{
      mode: string
      objective: string
      summary: string
      at: number | "Infinity" | "-Infinity" | "NaN"
    }>
  }

  export type IntelligencePackAssessment = {
    name: string
    version?: string
    ready: boolean
    detected?: {
      workload: string
      reason: string
    }
    requires: Array<{
      id: string
      usable: boolean
      reason?: string
    }>
  }

  export type IntelligenceProjectProfile = {
    root: string
    fingerprint: string
    scannedAt: number | "Infinity" | "-Infinity" | "NaN"
    findings: IntelligenceFinding[]
    projects: IntelligenceSubProject[]
    monorepo: boolean
    workloads: IntelligenceWorkload[]
    recommendations: IntelligenceRecommendation[]
    requirements: IntelligenceRequirement[]
    extensions: Record<string, number | "Infinity" | "-Infinity" | "NaN">
    warnings: string[]
    stats: {
      files: number | "Infinity" | "-Infinity" | "NaN"
      truncated: boolean
      reread: string[]
    }
    known: boolean
    drift?: IntelligenceDrift
    summary: string
  }

  export type IntelligenceRecommendation = {
    kind: "app" | "pack" | "runtime"
    id: string
    title: string
    confidence: IntelligenceConfidence
    reason: string
  }

  export type IntelligenceRequirement = {
    tool: string
    version?: string
    evidence: string
  }

  export type IntelligenceSetupPlan = {
    machine: {
      platform: string
      arch: string
      tools: Array<{
        id: string
        found: boolean
        version?: string
        path?: string
      }>
      servers: Array<{
        id: string
        name: string
        baseURL: string
        up: boolean
        models: string[]
        latencyMs?: number | "Infinity" | "-Infinity" | "NaN"
      }>
      keys: string[]
    }
    proposals: Array<{
      id: string
      title: string
      reason: string
      patch?: Record<string, unknown>
      command?: string
    }>
  }

  export type IntelligenceSubProject = {
    path: string
    name?: string
    manifest: string
    roles: string[]
    dependsOn: string[]
  }

  export type IntelligenceWebBinding = {
    origin: string
    access: "read" | "interact"
    workspace?: string
    profile: string
    createdAt: number | "Infinity" | "-Infinity" | "NaN"
  }

  export type IntelligenceWorkload = {
    id: string
    score: number | "Infinity" | "-Infinity" | "NaN"
    evidence: string[]
  }

  export type JobCodeMode = {
    kind: "codemode"
    id: string
    sessionID: SessionID
    status: JobStatus
    title?: string
    time: JobTime
    progress?: JobProgress
  }

  export type JobImage = {
    kind: "image"
    id: string
    sessionID: SessionID
    status: JobStatus
    title?: string
    time: JobTime
    progress?: JobProgress
    path: string
    model: string
  }

  export type JobInfo = JobShell | JobSubagent | JobImage | JobVideo | JobCodeMode

  export type JobProgress = {
    progress?: number
    total?: number
    message?: string
    phase?: string
    etaSeconds?: number
    previews?: string[]
  }

  export type JobShell = {
    kind: "shell"
    id: string
    sessionID: SessionID
    status: JobStatus
    title?: string
    time: JobTime
    progress?: JobProgress
    shellID: string
    command: string
    persistent?: boolean
  }

  export type JobStatus = "running" | "completed" | "error" | "cancelled"

  export type JobSubagent = {
    kind: "subagent"
    id: string
    sessionID: SessionID
    status: JobStatus
    title?: string
    time: JobTime
    progress?: JobProgress
    childSessionID: SessionID
    agent: string
    description: string
  }

  export type JobTime = {
    started: number
    completed?: number
  }

  export type JobVideo = {
    kind: "video"
    id: string
    sessionID: SessionID
    status: JobStatus
    title?: string
    time: JobTime
    progress?: JobProgress
    path: string
  }

  export type KnowledgeContradiction = {
    label: string
    handles: string[]
  }

  export type KnowledgeDocumentStatus = "indexed" | "failed" | "skipped" | "deleted" | "forgotten"

  export type KnowledgeFailure = {
    documentID: string
    path: string
    status: KnowledgeDocumentStatus
    kind: KnowledgeFailureKind
    detail: string
  }

  export type KnowledgeFailureKind = "malformed" | "unsupported" | "unavailable" | "permission" | "symlink" | "too_large" | "unreadable"

  export type KnowledgeForgetResult = {
    removed: number | "Infinity" | "-Infinity" | "NaN"
  }

  export type KnowledgeHit = {
    handle: string
    documentID: string
    path: string
    absolute?: string
    provenance: KnowledgeProvenance
    format: string
    label: string
    locator: KnowledgeLocator
    snippet: string
    score: number | "Infinity" | "-Infinity" | "NaN"
    revision: number | "Infinity" | "-Infinity" | "NaN"
    indexedAt: number | "Infinity" | "-Infinity" | "NaN"
    modifiedAt?: number | "Infinity" | "-Infinity" | "NaN"
    stale: boolean
    verified: boolean
    artifactID?: string
    alsoIn: string[]
  }

  export type KnowledgeLocator = {
    full?: boolean
    lines?: string
    section?: string
    fields?: string[]
    rows?: string
    sheet?: string
    range?: string
    slides?: string
    pages?: string
  }

  export type KnowledgeProvenance = "file" | "artifact" | "lesson" | "failure" | "decision"

  export type KnowledgeReadResult = {
    documentID: string
    path: string
    absolute?: string
    format: string
    provenance: KnowledgeProvenance
    revision: number | "Infinity" | "-Infinity" | "NaN"
    content: string
    unit: string
    totalUnits: number | "Infinity" | "-Infinity" | "NaN"
    truncated: boolean
    nextCursor?: string
    changed: boolean
    verified: boolean
  }

  export type KnowledgeSearchResult = {
    hits: KnowledgeHit[]
    refinements: string[]
    related: string[]
    contradictions: KnowledgeContradiction[]
    nextCursor?: string
    notice: string
  }

  export type KnowledgeSource = {
    id: string
    kind: KnowledgeSourceKind
    root: string
    active: boolean
    scanning: boolean
    generation: number | "Infinity" | "-Infinity" | "NaN"
    cursor?: string
    scanStarted?: number | "Infinity" | "-Infinity" | "NaN"
    scanFinished?: number | "Infinity" | "-Infinity" | "NaN"
    error?: string
  }

  export type KnowledgeSourceAction = "reindex" | "pause" | "revoke"

  export type KnowledgeSourceKind = "directory" | "records"

  export type KnowledgeStatus = {
    available: boolean
    reason?: string
    sources: KnowledgeSource[]
    documents: Record<string, number | "Infinity" | "-Infinity" | "NaN">
    chunks: number | "Infinity" | "-Infinity" | "NaN"
    failures: KnowledgeFailure[]
  }

  export type LearningApplicability = {
    paths?: string[]
    tools?: string[]
    skill?: string
    model?: string
    failureKind?: string
  }

  export type LearningEntry = {
    handle: string
    scope: string
    key: string
    kind: LearningExperienceKind
    text: string
    trust: LearningTrust
    tier: LearningTier
    provenance: LearningProvenance
    timeCreated: number
    timeUpdated: number
  }

  export type LearningEvaluation = {
    id: string
    procedureID: string
    version: number
    kind: LearningEvaluationKind
    passed?: boolean
    workload?: string
    runID?: string
    evidence: string[]
    detail: string
    at: number
  }

  export type LearningEvaluationKind = "reuse" | "person" | "regression" | "correction" | "transition"

  export type LearningExperienceKind = "implementation_pattern" | "task_strategy" | "tool_usage" | "environment_fix" | "user_correction" | "preference" | "decision" | "recovery_strategy" | "failed_approach" | "verification_technique" | "procedure" | "dependency_compat" | "research_technique" | "agent_allocation" | "skill_performance"

  export type LearningJob = {
    id: string
    kind: LearningJobKind
    projectID: string
    payload: LearningJobPayload
    status: LearningJobStatus
    attempts: number
    captured: number
    error?: string
    timeCreated: number
    timeUpdated: number
  }

  export type LearningJobAction = "pause" | "resume" | "cancel"

  export type LearningJobChanged = _Event1<"learning.job.changed", {
    jobID: string
    projectID: string
    kind: LearningJobKind
    status: LearningJobStatus
    captured: number
  }>

  export type LearningJobKind = "run_outcome" | "user_correction" | "teach" | "consolidate"

  export type LearningJobPayload = {
    runID?: string
    sessionID?: string
    directory?: string
    text?: string
    experience?: LearningExperienceKind
    subject?: string
    paths?: string[]
    everywhere?: boolean
  }

  export type LearningJobStatus = "queued" | "running" | "paused" | "cancelled" | "done" | "failed"

  export type LearningOrigin = "execution" | "user" | "model" | "external"

  export type LearningPolarity = "do" | "avoid"

  export type LearningProcedure = {
    id: string
    version: number
    projectID: string
    name: string
    purpose: string
    polarity: LearningPolarity
    applicability: LearningProcedureApplicability
    prerequisites: string[]
    capabilities: string[]
    steps: string[]
    limitations: string[]
    failureConditions: string[]
    verification: string[]
    evidence: string[]
    sources: string[]
    origin: LearningOrigin
    confidence: number | "Infinity" | "-Infinity" | "NaN"
    status: LearningProcedureStatus
    uses: number
    successes: number
    failures: number
    parentVersion?: number
    reason?: string
    timeCreated: number
    timeUpdated: number
  }

  export type LearningProcedureAction = "approve" | "quarantine" | "restore" | "retire" | "rollback" | "correct"

  export type LearningProcedureApplicability = {
    paths?: string[]
    tools?: string[]
    skill?: string
    model?: string
    failureKind?: string
    excludedWorkloads?: string[]
  }

  export type LearningProcedureChanged = _Event1<"learning.procedure.changed", {
    procedureID: string
    projectID: string
    version: number
    status: LearningProcedureStatus
    reason: string
  }>

  export type LearningProcedureChanges = {
    name?: string
    purpose?: string
    steps?: string[]
    limitations?: string[]
    failureConditions?: string[]
    verification?: string[]
    prerequisites?: string[]
  }

  export type LearningProcedureDetail = {
    current: LearningProcedure
    versions: LearningProcedure[]
    evaluations: LearningEvaluation[]
  }

  export type LearningProcedureStatus = "candidate" | "verified" | "quarantined" | "retired" | "superseded"

  export type LearningProvenance = {
    kind: LearningExperienceKind
    trust: LearningTrust
    origin: LearningOrigin
    context: string
    applicability: LearningApplicability
    evidence: string[]
    refs: string[]
    sessionID?: string
    runID?: string
    observedAt: number
    uses: number
    successes: number
    failures: number
  }

  export type LearningStatus = {
    enabled: boolean
    paused: boolean
    yielding?: LearningYield
    counts: {
      queued: number
      running: number
      paused: number
      cancelled: number
      done: number
      failed: number
    }
    entries: number
    byTrust: {
      untrusted: number
      observed: number
      verified: number
      confirmed: number
    }
    reuse: {
      uses: number
      successes: number
      failures: number
    }
    jobs: LearningJob[]
  }

  export type LearningTier = "user_request" | "project_requirement" | "security_policy" | "verified_fact" | "historical_preference" | "procedural" | "candidate" | "unverified"

  export type LearningTrust = "untrusted" | "observed" | "verified" | "confirmed"

  export type LearningYield = "paused" | "foreground" | "load"

  export type LocationPublicInfo = {
    directory: AbsolutePath
    project: {
      id: ProjectID
      directory: AbsolutePath
      canonical: AbsolutePath
    }
  }

  export type LocationPublicRef = {
    directory: AbsolutePath
  }

  export type LocationShutdown = _Event1<"location.shutdown", unknown>

  export type MachineFileEntry = {
    path: string
    type: "file" | "directory"
  }

  export type MachineFileTicket = {
    url: string
    expires?: number | null
  }

  export type MachineInfo = {
    id: string
    status: MachineStatus
  }

  export type MachineInvite = {
    name: string
    join: string
    expires: number
    reach: Array<MachineReach | {
      type: "iroh"
      relays?: string[]
    }>
  }

  export type MachineReach = {
    type: "url"
    url: string
  }

  export type MachineRefusal = {
    type: "protocol-mismatch"
    worker: number
    server: number
  } | {
    type: "protocol-error"
  }

  export type MachineStatus = {
    type: "unpaired"
  } | {
    type: "offline"
  } | {
    type: "online"
    os: string
    arch: string
    version?: string
    connection?: MachineTransport
  } | {
    type: "incompatible"
    reason: MachineRefusal
  }

  export type MachineTransport = {
    type: "websocket"
  } | {
    type: "iroh"
    route?: {
      path: "direct" | "relayed"
      rtt: number | "Infinity" | "-Infinity" | "NaN"
    }
  }

  export type MachineUpdateMode = "drain" | "force"

  export type MachineUpdateResult = {
    machine: string
    version: MachineVersion
    state: MachineUpdateState
    runningProcesses?: number
    activeForwards?: number
  }

  export type MachineUpdateState = "downloading" | "draining" | "restarting" | "up-to-date"

  export type MachineVersion = string

  export type McpAppCallResult = {
    isError: boolean
    content: Array<Record<string, unknown>>
    structuredContent?: unknown
    _meta?: Record<string, unknown>
  }

  export type McpLocalConfigEncoded = {
    type: "local"
    command: string[]
    cwd?: string
    environment?: Record<string, string>
    disabled?: boolean
    codemode?: boolean
    allow_tools?: string[]
    deny_tools?: string[]
    timeout?: {
      startup?: number
      catalog?: number
      execution?: number
    }
    protocol?: McpProtocol
    pool?: boolean
  }

  export type McpOAuthConfigEncoded = {
    client_id?: string
    client_secret?: string
    scope?: string
    callback_port?: number
    redirect_uri?: string
    auth_server_metadata_url?: string
  }

  /** MCP protocol negotiation. "auto" (default) probes for the 2026-07-28 revision and falls back to legacy when the server does not support it. "legacy" opens with the initialize handshake and speaks protocol revisions up to 2025-11-25. "2026-07-28" requires that revision and fails otherwise. */
  export type McpProtocol = "legacy" | "auto" | "2026-07-28"

  export type McpRemoteConfigEncoded = {
    type: "remote"
    url: string
    headers?: Record<string, string>
    oauth?: McpOAuthConfigEncoded | false
    identity?: string
    disabled?: boolean
    codemode?: boolean
    allow_tools?: string[]
    deny_tools?: string[]
    timeout?: {
      startup?: number
      catalog?: number
      execution?: number
    }
    protocol?: McpProtocol
    pool?: boolean
  }

  export type McpResource = {
    server: string
    name: string
    uri: string
    description?: string
    mimeType?: string
  }

  export type McpResourceCatalog = {
    resources: McpResource[]
    templates: McpResourceTemplate[]
  }

  export type McpResourceContent = {
    server: string
    uri: string
    contents: McpResourceContentPart[]
  }

  export type McpResourceContentPart = {
    type: "text"
    uri: string
    text: string
    mimeType?: string
    _meta?: Record<string, unknown>
  } | {
    type: "blob"
    uri: string
    blob: string
    mimeType?: string
    _meta?: Record<string, unknown>
  }

  export type McpResourceTemplate = {
    server: string
    name: string
    uriTemplate: string
    description?: string
    mimeType?: string
  }

  export type McpResourcesChanged = _Event1<"mcp.resources.changed", {
    server: string
  }>

  export type McpServer = {
    name: string
    status: McpStatusConnected | McpStatusPending | McpStatusDisabled | McpStatusFailed | McpStatusNeedsAuth
    title?: string
    integrationID?: IntegrationID
  }

  export type McpStatusChanged = _Event1<"mcp.status.changed", {
    server: string
  }>

  export type McpStatusConnected = {
    status: "connected"
  }

  export type McpStatusDisabled = {
    status: "disabled"
  }

  export type McpStatusFailed = {
    status: "failed"
    error: string
  }

  export type McpStatusNeedsAuth = {
    status: "needs_auth"
    error: string
  }

  export type McpStatusPending = {
    status: "pending"
  }

  export type MemoryEntry = {
    scope: string
    key: string
    value: string
    source: string
    timeUpdated: number | "Infinity" | "-Infinity" | "NaN"
  }

  export type ModelCacheFormat = "anthropic" | "alibaba"

  export type ModelCapabilities = {
    tools: boolean
    freeform?: ToolFreeformFormat[]
    input: string[]
    output: string[]
    temperature?: boolean
  }

  export type ModelCompatibility = {
    reasoningField?: ModelReasoningField
    requireReasoning?: boolean
    maxTokensField?: ModelMaxTokensField
    requireFinishReason?: boolean
    requireAssistantAfterTool?: boolean
    supportsPromptCacheKey?: boolean
    streamUsage?: boolean
    cacheFormat?: ModelCacheFormat
    requireSignature?: boolean
    supportsThinkingBlockBinding?: boolean
    supportsEffortUpdates?: boolean
    supportsSystemUpdates?: boolean
    mediaInput?: ModelMediaInput
  }

  export type ModelCost = {
    tier?: {
      type: "context"
      size: number
    }
    input: MoneyUSDPerMillionTokens
    output: MoneyUSDPerMillionTokens
    cache: {
      read: MoneyUSDPerMillionTokens
      write: MoneyUSDPerMillionTokens
    }
  }

  export type ModelInfo = {
    id: string
    modelID: string
    providerID: ProviderID
    canonical?: ProviderID
    type?: ModelType
    family?: string
    name: string
    compatibility?: ModelCompatibility
    package?: string
    realtime?: ModelRealtime
    settings?: ModelSettings
    headers?: Record<string, string>
    body?: Record<string, unknown>
    capabilities: ModelCapabilities
    variants: ModelVariant[]
    experimental?: {
      speed?: ModelSpeed
      promotion?: ModelPromotion
      defaultVariant?: string
    }
    time: {
      released: number
    }
    cost: ModelCost[]
    status: "alpha" | "beta" | "deprecated" | "active"
    enabled: boolean
    limit: {
      context: number
      input?: number
      output: number
    }
  }

  export type ModelMaxTokensField = "max_completion_tokens" | "max_tokens"

  export type ModelMediaInput = "assets" | "state" | "root"

  export type ModelPromotion = {
    factor: number
    until: string
  }

  export type ModelRealtime = {
    protocol: string
    transports?: Array<"webrtc" | "websocket">
    auth?: ModelRealtimeAuth
  }

  export type ModelRealtimeAuth = "ephemeral" | "none" | "direct"

  export type ModelReasoningField = "reasoning" | "reasoning_content" | "reasoning_text" | string

  export type ModelRef = {
    id: string
    providerID: ProviderID
    variant?: string
  }

  export type ModelSettings = Record<string, unknown>

  export type ModelSpeed = {
    base: string
    id: string
    faster: boolean
  }

  export type ModelType = "chat" | "decision" | "image" | "video" | "realtime" | "embedding" | "transcription" | "speech" | string

  export type ModelUpdated = _Event1<"model.updated", unknown>

  export type ModelVariant = {
    id: string
    settings?: ModelVariantSettings
    headers?: Record<string, string>
    body?: Record<string, unknown>
  }

  export type ModelVariantSettings = Record<string, unknown>

  export type ModelsDevRefreshed = _Event1<"models-dev.refreshed", unknown>

  export type MoneyUSD = number

  export type MoneyUSDPerMillionTokens = number

  export type OrchestrationActiveSkillRef = {
    id: string
    name: string
    version?: string
    topology: OrchestrationKeelAllocationTopology
  }

  export type OrchestrationArtifactDependency = {
    artifactID: OrchestrationArtifactRecordID
    uri?: OrchestrationArtifactRef
    sha256?: OrchestrationSha256Hex
    relation: OrchestrationArtifactDependencyRelation
  }

  export type OrchestrationArtifactDependencyRelation = "derived_from" | "references" | "validates" | "supersedes"

  export type OrchestrationArtifactItemView = {
    id: OrchestrationArtifactRecordID
    logicalKey: string
    runID: OrchestrationRunID
    projectID?: string
    nodeID: OrchestrationNodeIDEncoded
    sessionID?: SessionID
    kind: OrchestrationArtifactKind
    path: string
    uri: OrchestrationArtifactRef
    versionedUri: string
    mediaType?: string
    sizeBytes: number
    sha256: OrchestrationSha256Hex
    version: number
    canonical: boolean
    ephemeral: boolean
    owner: OrchestrationArtifactOwner
    dependencies: OrchestrationArtifactDependency[]
    lifecycle: OrchestrationArtifactLifecycle
    statusDetail: OrchestrationArtifactStatusDetail
    valid: boolean
    invalidationReason?: string
    invalidatedByArtifactID?: OrchestrationArtifactRecordID
    regenerationRequested: boolean
    evidenceIDs?: OrchestrationVerificationEvidenceID[]
    provenance: OrchestrationProvenance
    timeCreated: number
    timeUpdated: number
  }

  export type OrchestrationArtifactKind = "code" | "pdf" | "xlsx" | "pptx" | "docx" | "csv" | "image" | "video" | "cad" | "report" | "data" | "other"

  export type OrchestrationArtifactLifecycle = "generated" | "tested" | "verified" | "invalidated"

  export type OrchestrationArtifactLineageResponse = {
    artifact: OrchestrationArtifactItemView
    upstream: OrchestrationArtifactItemView[]
    directDownstream: OrchestrationArtifactItemView[]
    transitiveDownstream: OrchestrationArtifactItemView[]
    versions: OrchestrationArtifactItemView[]
  }

  export type OrchestrationArtifactListResponse = {
    items: OrchestrationArtifactItemView[]
    total: number
    counts: {
      verified: number
      outdated: number
      invalid: number
      unavailable: number
      generated: number
      canonical: number
    }
  }

  export type OrchestrationArtifactOwner = {
    nodeID: OrchestrationNodeIDEncoded
    sessionID?: SessionID
    agentRole?: string
    worktree?: string
  }

  export type OrchestrationArtifactPreviewResponse = {
    handle: string
    artifact: OrchestrationArtifactItemView
    checksumValid: boolean
    outdated: boolean
    truncated: boolean
    binary: boolean
    totalBytes: number
    totalLines?: number
    content?: string
    untrustedDataNotice: string
  }

  export type OrchestrationArtifactRecordID = string

  export type OrchestrationArtifactRef = string

  export type OrchestrationArtifactRegenerateResponse = {
    artifactID: OrchestrationArtifactRecordID
    requested: boolean
    affectedArtifactIDs: OrchestrationArtifactRecordID[]
    reason: string
  }

  export type OrchestrationArtifactRemoveResponse = {
    path: string
    removedArtifactIDs: OrchestrationArtifactRecordID[]
    fileDeleted: boolean
    usedBy: string[]
    refused?: "changed" | "tracked" | "unsafe" | "failed"
    reason?: string
  }

  export type OrchestrationArtifactStatusDetail = "generated" | "tested" | "verified" | "outdated" | "invalid" | "unavailable"

  export type OrchestrationArtifactVerifyResponse = {
    ok: boolean
    status: "valid" | "checksum_mismatch" | "unavailable"
    artifactID: OrchestrationArtifactRecordID
    expectedSha256: OrchestrationSha256Hex
    actualSha256?: string
    invalidatedDownstream: OrchestrationArtifactRecordID[]
  }

  export type OrchestrationAssumption = {
    id: string
    statement: string
    confidence: OrchestrationUnitInterval
    status: OrchestrationAssumptionStatus
    impact: "low" | "medium" | "high"
    evidenceID?: OrchestrationVerificationEvidenceID
  }

  export type OrchestrationAssumptionStatus = "unverified" | "confirmed" | "falsified"

  export type OrchestrationBlackboardEntryID = string

  export type OrchestrationBlackboardEntryKind = "fact" | "assumption" | "finding" | "artifact_ref" | "decision"

  export type OrchestrationBlackboardItemView = {
    id: OrchestrationBlackboardEntryID
    runID: OrchestrationRunID
    projectID?: string
    authorNodeID: OrchestrationNodeIDEncoded
    authorSessionID?: SessionID
    kind: OrchestrationBlackboardEntryKind
    scope: string
    key: string
    summary: string
    value: unknown
    confidence: OrchestrationUnitInterval
    status: OrchestrationEpistemicStatus
    verified: boolean
    evidenceID?: OrchestrationVerificationEvidenceID
    evidenceRefs?: OrchestrationResourceRef[]
    artifactRef?: OrchestrationResourceRef
    revision: OrchestrationRevision
    previousRevision?: number
    supersedesID?: OrchestrationBlackboardEntryID
    supersededByID?: OrchestrationBlackboardEntryID
    contradictsID?: OrchestrationBlackboardEntryID
    observedAt: number
    validUntil?: number
    handoffToNodeID?: string
    provenance?: OrchestrationProvenance
    handle: OrchestrationBlackboardRef
    scopedHandle: string
    timeCreated: number
    timeUpdated: number
  }

  export type OrchestrationBlackboardListResponse = {
    items: OrchestrationBlackboardItemView[]
    total: number
    counts: {
      fact: number
      assumption: number
      finding: number
      decision: number
      artifact_ref: number
      contradictions: number
    }
  }

  export type OrchestrationBlackboardRef = string

  export type OrchestrationBlobRef = string

  export type OrchestrationCapabilityView = {
    id: string
    kind: string
    title: string
    mode: string
    status: string
    detail: string
    usable: boolean
    reason?: string
    provision?: string
  }

  export type OrchestrationComplexity = "trivial" | "low" | "medium" | "high" | "critical"

  export type OrchestrationContextAllocationBucket = {
    layer: OrchestrationContextLayer
    label: string
    tokens: number
    softBudget: number
    protected: boolean
    itemsCount: number
    truncated: boolean
  }

  export type OrchestrationContextDiagnostics = {
    sessionID?: SessionID
    runID?: OrchestrationRunID
    mode: OrchestrationExecutiveMode
    modelID?: string
    modelContextWindow: number
    outputReserve: number
    softTargetTokens: number
    effectiveBudgetTokens: number
    totalTokens: number
    estimatedTokens: number
    measuredTokens?: number
    cachedInputTokens?: number
    exceededSoftTarget: boolean
    withinModelLimit: boolean
    prefixCacheStable: boolean
    layers: OrchestrationContextAllocationBucket[]
    retrieved: OrchestrationRetrievedKnowledgeItem[]
    excluded: OrchestrationExcludedKnowledgeItem[]
    conflicts: OrchestrationMemoryConflict[]
    deduplicatedCount: number
    maskedObservationsCount: number
    reductions: OrchestrationContextReductionEvent[]
    capsule?: OrchestrationMissionCapsule
    lastTransfer?: OrchestrationContextTransferPacket
    integrityOk: boolean
    integrityErrors: string[]
    updatedAt: number
  }

  export type OrchestrationContextLayer = "L0_protected" | "L1_mission" | "L2_skills" | "L3_knowledge" | "L4_working" | "L5_external"

  export type OrchestrationContextReductionEvent = {
    stage: OrchestrationContextReductionStage
    tokensBefore: number
    tokensAfter: number
    itemsAffected: number
    at: number
    detail: string
  }

  export type OrchestrationContextReductionStage = "dedup" | "obsolete_prune" | "observation_mask" | "optional_evict" | "selective_compress" | "reconstruct" | "budget_expand"

  export type OrchestrationContextTransferKind = "model_to_model" | "agent_to_agent" | "skill_to_skill" | "session_to_session" | "compaction" | "failure_recovery" | "plan_to_impl" | "impl_to_verify" | "research_to_artifact" | "contract_revision"

  export type OrchestrationContextTransferPacket = {
    kind: OrchestrationContextTransferKind
    fromActor: string
    toActor: string
    capsule: OrchestrationMissionCapsule
    scopedFindings: string[]
    artifactRefs: string[]
    unloadedSkills: string[]
    failureSummary?: string
    invalidatedRefs: string[]
    validatedAt: number
  }

  export type OrchestrationContract = {
    version: number
    nodeID: OrchestrationNodeIDEncoded
    mission: string
    goal: string
    acceptance: string[]
    writeScope: string[]
    forbidden: string[]
    amendments: string[]
    checks?: string[]
    request?: string
  }

  export type OrchestrationContractPreview = {
    goal: string
    assumptions: string[]
    checks: string[]
    deliverables?: string[]
  }

  export type OrchestrationContractRevisionRecord = {
    revision: OrchestrationRevision
    objective: string
    amendment: string
    actor: string
    mode: OrchestrationExecutiveMode
    affectedTasks: string[]
    preservedTasks: string[]
    invalidatedArtifacts: string[]
    at: number
  }

  export type OrchestrationCorrelation = {
    runID?: OrchestrationRunID
    sessionID?: SessionID
    nodeID?: string
    taskID?: OrchestrationTaskID
    operationID?: OrchestrationOperationID
    parentOperationID?: OrchestrationOperationID
    causationID?: string
    traceID?: string
  }

  export type OrchestrationDecisionHistoryEntry = {
    id: OrchestrationExecutiveDecisionID
    mode: OrchestrationExecutiveMode
    objective: string
    summary: string
    at: number
    reason?: string
  }

  export type OrchestrationDirectExecutiveDecision = {
    schemaVersion?: OrchestrationSchemaVersionEncoded
    id: OrchestrationExecutiveDecisionID
    objective: string
    complexity: OrchestrationComplexity
    ambiguity: OrchestrationUnitInterval
    confidence: OrchestrationUnitInterval
    reasoningSummary: string
    assumptions: OrchestrationAssumption[]
    openQuestions?: string[]
    clarifyingQuestion?: string
    contractPreview?: OrchestrationContractPreview
    contract?: OrchestrationContract
    executionPolicy?: OrchestrationExecutionPolicy
    correlation?: OrchestrationCorrelation
    provenance?: OrchestrationProvenance
    metadata?: OrchestrationExtensibleMetadata
    timeCreated: number
    mode: "direct"
    fastPathReason: string
    targetFiles?: string[]
  }

  export type OrchestrationEndReason = "completed" | "budget" | "interrupted" | "failed"

  export type OrchestrationEpistemicStatus = "unverified" | "verified" | "disputed" | "superseded"

  export type OrchestrationExcludedKnowledgeItem = {
    handle: string
    category: OrchestrationMemoryCategory
    title: string
    reason: string
    tokenCost: number
  }

  export type OrchestrationExecutionPolicy = {
    modelProfile?: string
    maxBudgetUsd?: number
    maxLatencyMs?: number
    requireIndependentVerifier?: boolean
    experimental?: OrchestrationExtensibleMetadata
  }

  export type OrchestrationExecutiveDecision = OrchestrationDirectExecutiveDecision | OrchestrationSpecializedExecutiveDecision | OrchestrationOrchestratedExecutiveDecision | OrchestrationQualityFirstExecutiveDecision

  export type OrchestrationExecutiveDecisionID = string

  export type OrchestrationExecutiveMode = "direct" | "specialized" | "orchestrated" | "quality_first"

  export type OrchestrationExecutiveWhyView = {
    sessionID?: SessionID
    runID?: OrchestrationRunID
    decision: OrchestrationExecutiveDecision
    revision: OrchestrationRevision
    modeNumber: 1 | 2 | 3 | 4
    modeLabel: string
    preview: string
    explanation: {
      objective: string
      summary: string
      confidence: OrchestrationUnitInterval
      ambiguity: OrchestrationUnitInterval
      assumptions: OrchestrationAssumption[]
      confirmedRequirements: string[]
      deliverables: string[]
      checks: string[]
      skills: string[]
      topology: OrchestrationKeelAllocationTopology
      models: OrchestrationModelAllocationView[]
      fallbackStrategy?: string
      clarifyingQuestion?: string
    }
    history: OrchestrationDecisionHistoryEntry[]
    revisions: OrchestrationContractRevisionRecord[]
    verificationProgress: {
      planned: number
      passed: number
      failed: number
      pending: number
      evidence: OrchestrationVerificationEvidence[]
    }
    context?: OrchestrationContextDiagnostics
    escalations: OrchestrationModeEscalationRecord[]
    updatedAt: number
  }

  export type OrchestrationExtensibleMetadata = Record<string, unknown>

  export type OrchestrationFailureAttempt = {
    attempt: number
    kind: OrchestrationFailureKind
    fingerprint: string
    strategy?: OrchestrationRecoveryAction
    timestamp: number
  }

  export type OrchestrationFailureCause = {
    summary: string
    confidence: OrchestrationUnitInterval
    status: "suspected" | "confirmed"
    source: "classifier" | "model"
    evidenceIDs: OrchestrationVerificationEvidenceID[]
  }

  export type OrchestrationFailureClass = "env_missing" | "tool_error" | "skill_clash" | "model_limit" | "verification_fail" | "permission_denied"

  export type OrchestrationFailureKind = "env_missing" | "tool_error" | "skill_clash" | "model_limit" | "verification_fail" | "permission_denied" | "timeout" | "process_restart" | "unknown" | "provider_outage" | "rate_limit" | "auth_failure" | "credential_expired" | "context_exhausted" | "invalid_model_response" | "build_failed" | "test_failed" | "invalid_dependency" | "incompatible_version" | "artifact_corrupt" | "stale_input" | "invalid_dependency_graph" | "ownership_conflict" | "resource_exhausted" | "deadlock" | "interrupted" | "unknown_external_outcome" | "harness_defect"

  export type OrchestrationFailureRecord = {
    schemaVersion?: OrchestrationSchemaVersionEncoded
    id: OrchestrationFailureRecordID
    runID: OrchestrationRunID
    nodeID?: string
    taskID?: OrchestrationTaskID
    sessionID?: SessionID
    agent?: string
    model?: string
    skill?: string
    tool?: string
    operation?: string
    kind: OrchestrationFailureKind
    failureClass: OrchestrationFailureClass
    symptoms: string[]
    fingerprint: string
    evidenceIDs: OrchestrationVerificationEvidenceID[]
    evidenceRefs: string[]
    attemptedStrategy?: OrchestrationRecoveryAction
    retryHistory: OrchestrationFailureAttempt[]
    cause?: OrchestrationFailureCause
    recovery?: OrchestrationFailureRecovery
    timestamp: number
  }

  export type OrchestrationFailureRecordID = string

  export type OrchestrationFailureRecovery = {
    status: "needs_you" | "reallocated" | "irrecoverable" | "recovered"
    reason: string
    breaker: boolean
    preserved: string[]
    invalidated: string[]
    reconciled: OrchestrationIdempotencyKeyEncoded[]
    unknown: OrchestrationIdempotencyKeyEncoded[]
    kept?: OrchestrationIdempotencyKeyEncoded[]
    compensated?: OrchestrationIdempotencyKeyEncoded[]
    escalatedTo?: OrchestrationExecutiveMode
  }

  export type OrchestrationIdempotencyKeyEncoded = string

  export type OrchestrationIsolationMetadata = {
    topology: OrchestrationKeelAllocationTopology
    contextMode: "shared" | "fresh" | "private"
    sandbox: OrchestrationIsolationSandbox
    worktree?: string
    runtime?: string
    loadedSkills: string[]
    excludedSkills?: string[]
    permissionScope?: OrchestrationPermissionScope
  }

  export type OrchestrationIsolationSandbox = "none" | "worktree" | "bwrap" | "container" | "e2b"

  export type OrchestrationKeelAllocationTopology = "single" | "composed" | "sequential" | "isolated"

  export type OrchestrationKind = "root" | "major-group-lead" | "minor-group-lead" | "broad-occupation-lead" | "occupation-agent" | "general-activity" | "intermediate-activity" | "detailed-activity" | "engine-role" | "extension-lead" | "extension-agent" | "verifier"

  export type OrchestrationLessonRecorded = _Event2<"orchestration.lesson.recorded", {
    runID: OrchestrationRunID
    lessonID: string
    nodeID: OrchestrationNodeIDEncoded
    paths: string[]
    text: string
  }>

  export type OrchestrationLessonsPruned = _Event2<"orchestration.lessons.pruned", {
    runID: OrchestrationRunID
    lessonIDs: string[]
  }>

  export type OrchestrationLevel = "L0" | "L1" | "L2" | "L3" | "L4" | "A1" | "A2" | "A3" | "E1" | "E2" | "E3" | "E4" | "X1" | "X" | "LN"

  export type OrchestrationLockFinding = {
    kind: "dependency_cycle" | "orphaned_wait" | "stale_lease" | "scope_contention" | "tree_lock" | "capacity_wait"
    summary: string
    taskIDs: OrchestrationTaskID[]
    subjects: string[]
  }

  export type OrchestrationManifest = {
    run: OrchestrationRunRecord
    nodes: OrchestrationNodeRecord[]
    workOrders: OrchestrationWorkOrder[]
    signoffs?: OrchestrationSignoff[]
  }

  export type OrchestrationMemoryCategory = "user" | "project" | "semantic" | "episodic" | "procedural" | "failure" | "working" | "mission" | "skill" | "shared" | "temporal" | "artifact"

  export type OrchestrationMemoryConflict = {
    id: string
    topic: string
    entries: OrchestrationMemoryConflictEntry[]
    resolutionHint: string
  }

  export type OrchestrationMemoryConflictEntry = {
    handle: string
    scope: string
    value: string
    observedAt: number
    verified: boolean
  }

  export type OrchestrationMemorySearchResponse = {
    items: OrchestrationRetrievedKnowledgeItem[]
    conflicts: OrchestrationMemoryConflict[]
    total: number
  }

  export type OrchestrationMissionCapsule = {
    schemaVersion?: OrchestrationSchemaVersionEncoded
    capsuleID: string
    sessionID: string
    runID?: OrchestrationRunID
    contractRevision: OrchestrationRevision
    mode: OrchestrationExecutiveMode
    objective: string
    requirements: string[]
    assumptions: OrchestrationAssumption[]
    activeSkills: OrchestrationActiveSkillRef[]
    blackboardRefs: string[]
    artifactRefs: string[]
    evidenceRefs: string[]
    pendingOperationRefs: string[]
    lessonRefs: string[]
    historicalRefs: string[]
    taskSummary?: string
    restoredAt?: number
    createdAt: number
  }

  export type OrchestrationModeEscalationRecord = {
    fromMode: OrchestrationExecutiveMode
    toMode: OrchestrationExecutiveMode
    reason: string
    at: number
  }

  export type OrchestrationModelAllocationView = {
    role: string
    modelID: string
    providerID?: string
    tier?: string
    fallbackReason?: string
  }

  export type OrchestrationNode = {
    id: OrchestrationNodeIDEncoded
    name: string
    kind: OrchestrationKind
    level: OrchestrationLevel
    parent?: string
    detail: string
    gate?: string
    template: OrchestrationTemplate
    path: OrchestrationNodeIDEncoded[]
    children: OrchestrationNodeIDEncoded[]
  }

  export type OrchestrationNodeEnded = _Event2<"orchestration.node.ended", {
    runID: OrchestrationRunID
    sessionID: SessionID
    outcome: OrchestrationOutcome
    attempts: number
    contractVersion: number
    verifierSessionIDs: SessionID[]
    summary?: string
  }>

  export type OrchestrationNodeIDEncoded = string

  export type OrchestrationNodePromoted = _Event2<"orchestration.node.promoted", {
    runID: OrchestrationRunID
    sessionID: SessionID
    from: OrchestrationTier
    to: OrchestrationTier
    fingerprint: string
  }>

  export type OrchestrationNodeRecord = {
    sessionID: SessionID
    runID: OrchestrationRunID
    parentSessionID: SessionID
    nodeID: OrchestrationNodeIDEncoded
    template: OrchestrationTemplateRole
    tier: OrchestrationTier
    hops: number
    tainted: boolean
    outcome?: OrchestrationRecordOutcome
    attempts?: number
    contractVersion?: number
    verifierSessionIDs: SessionID[]
    skill?: string
    model?: string
    summary?: string
    recovery?: {
      attempt: number
      strategy: OrchestrationRecoveryStrategy
      reason: string
    }
    timeCreated: number
  }

  export type OrchestrationNodeRecovered = _Event2<"orchestration.node.recovered", {
    runID: OrchestrationRunID
    sessionID: SessionID
    attempt: number
    strategy: OrchestrationRecoveryStrategy
    reason: string
  }>

  export type OrchestrationNodeSigned = _Event2<"orchestration.node.signed", {
    runID: OrchestrationRunID
    nodeID: OrchestrationNodeIDEncoded
    gate: string
    decision: OrchestrationSignoffDecision
    callerSessionID: SessionID
  }>

  export type OrchestrationNodeStarted = _Event2<"orchestration.node.started", {
    runID: OrchestrationRunID
    sessionID: SessionID
    parentSessionID: SessionID
    nodeID: OrchestrationNodeIDEncoded
    template: OrchestrationTemplateRole
    tier: OrchestrationTier
    hops: number
    skill?: string
    model?: string
  }>

  export type OrchestrationNodeTainted = _Event2<"orchestration.node.tainted", {
    runID: OrchestrationRunID
    sessionID: SessionID
    tool: string
    markers: string[]
  }>

  export type OrchestrationOperationID = string

  export type OrchestrationOrchestratedExecutiveDecision = {
    schemaVersion?: OrchestrationSchemaVersionEncoded
    id: OrchestrationExecutiveDecisionID
    objective: string
    complexity: OrchestrationComplexity
    ambiguity: OrchestrationUnitInterval
    confidence: OrchestrationUnitInterval
    reasoningSummary: string
    assumptions: OrchestrationAssumption[]
    openQuestions?: string[]
    clarifyingQuestion?: string
    contractPreview?: OrchestrationContractPreview
    contract?: OrchestrationContract
    executionPolicy?: OrchestrationExecutionPolicy
    correlation?: OrchestrationCorrelation
    provenance?: OrchestrationProvenance
    metadata?: OrchestrationExtensibleMetadata
    timeCreated: number
    mode: "orchestrated"
    plannedNodes: OrchestrationNodeIDEncoded[]
    skillAllocation?: OrchestrationSkillAllocation
    parallelism?: number
    requiresBlackboard: boolean
  }

  export type OrchestrationOutcome = "passed" | "failed" | "escalated"

  export type OrchestrationPermissionScope = {
    readScopes: string[]
    writeScopes: string[]
    allowedTools?: string[]
    allowedSkills?: string[]
    network?: "none" | "restricted" | "full"
    secretScopes?: string[]
  }

  export type OrchestrationPick = {
    chosen: OrchestrationNodeIDEncoded
    byOverlap: OrchestrationNodeIDEncoded
    shortlist: OrchestrationNodeIDEncoded[]
    reason: string
  }

  export type OrchestrationProvenance = {
    source: OrchestrationProvenanceSource
    actor: string
    nodeID?: string
    sessionID?: SessionID
    skillID?: string
    skillVersion?: string
    model?: string
    tool?: string
    causationID?: string
    sourceRefs?: OrchestrationResourceRef[]
  }

  export type OrchestrationProvenanceSource = "user" | "executive" | "kernel" | "specialist" | "verifier" | "tool" | "mcp" | "system"

  export type OrchestrationQualityFirstExecutiveDecision = {
    schemaVersion?: OrchestrationSchemaVersionEncoded
    id: OrchestrationExecutiveDecisionID
    objective: string
    complexity: OrchestrationComplexity
    ambiguity: OrchestrationUnitInterval
    confidence: OrchestrationUnitInterval
    reasoningSummary: string
    assumptions: OrchestrationAssumption[]
    openQuestions?: string[]
    clarifyingQuestion?: string
    contractPreview?: OrchestrationContractPreview
    contract?: OrchestrationContract
    executionPolicy?: OrchestrationExecutionPolicy
    correlation?: OrchestrationCorrelation
    provenance?: OrchestrationProvenance
    metadata?: OrchestrationExtensibleMetadata
    timeCreated: number
    mode: "quality_first"
    plannedNodes: OrchestrationNodeIDEncoded[]
    branches: number
    independentVerifierRequired: true
    verificationMethods: OrchestrationVerifierKind[]
    skillAllocation?: OrchestrationSkillAllocation
  }

  export type OrchestrationRecordOutcome = "passed" | "failed" | "escalated" | "finished" | "stopped"

  export type OrchestrationRecordRoute = "fast" | "hierarchy" | "residual" | "direct"

  export type OrchestrationRecoveryAction = "retry" | "replan" | "switch_model" | "switch_skill" | "escalate_mode" | "rollback" | "reconcile" | "resume" | "backoff" | "provision" | "park"

  export type OrchestrationRecoveryEffectiveness = {
    kind: OrchestrationFailureKind
    strategy: OrchestrationRecoveryAction
    tried: number
    resolved: number
    changed: number
    repeated: number
    rate: OrchestrationUnitInterval
  }

  export type OrchestrationRecoveryHistory = {
    failures: OrchestrationFailureRecord[]
    issues: OrchestrationRecoveryIssue[]
  }

  export type OrchestrationRecoveryInsight = {
    runID?: OrchestrationRunID
    timeline: OrchestrationRecoveryTimelineEntry[]
    steps: OrchestrationRecoveryStep[]
    effectiveness: OrchestrationRecoveryEffectiveness[]
    providers: OrchestrationReliabilityScore[]
    tools: OrchestrationReliabilityScore[]
    locks: OrchestrationLockFinding[]
    issues: OrchestrationRecoveryIssue[]
  }

  export type OrchestrationRecoveryIssue = {
    key: string
    kind: "harness_defect" | "skill_refinement"
    summary: string
    proposal: string
    failureKind: OrchestrationFailureKind
    fingerprint: string
    skill?: string
    occurrences: number
    runIDs: OrchestrationRunID[]
    failureRecordIDs: OrchestrationFailureRecordID[]
    evidenceIDs: OrchestrationVerificationEvidenceID[]
    symptoms: string[]
    timeCreated: number
    timeUpdated: number
  }

  export type OrchestrationRecoveryStep = {
    failureRecordID: OrchestrationFailureRecordID
    nodeID?: string
    attempt: number
    kind: OrchestrationFailureKind
    fingerprint: string
    strategy?: OrchestrationRecoveryAction
    result: "repeated" | "changed" | "resolved" | "unresolved"
    timestamp: number
  }

  export type OrchestrationRecoveryStrategy = "retry" | "reframe" | "stop"

  export type OrchestrationRecoveryTimelineEntry = {
    at: number
    type: "node_started" | "node_ended" | "attempt_failed" | "recovery_ended" | "operation"
    nodeID?: string
    summary: string
    ref?: string
  }

  export type OrchestrationRegistryDiagnostics = {
    healthy: boolean
    missingFiles?: number
    blackboardEntries: number
    artifacts: number
    checksumFailures: number
    brokenReferences: number
    staleArtifacts: number
    contradictions: number
    error?: string
  }

  export type OrchestrationReliabilityScore = {
    subject: string
    successes: number
    failures: number
    score: OrchestrationUnitInterval
    kinds: OrchestrationFailureKind[]
  }

  export type OrchestrationResourceRef = OrchestrationArtifactRef | OrchestrationBlackboardRef | OrchestrationBlobRef

  export type OrchestrationRetrievedKnowledgeItem = {
    id: string
    handle: string
    category: OrchestrationMemoryCategory
    source: string
    scope: string
    title: string
    summary: string
    score: number | "Infinity" | "-Infinity" | "NaN"
    tokenCost: number
    relevancePerToken: number | "Infinity" | "-Infinity" | "NaN"
    verified: boolean
    provenance: string
    observedAt: number
    superseded?: boolean
    conflictWith?: string
    reason: string
  }

  export type OrchestrationRevision = number

  export type OrchestrationRoute = "fast" | "hierarchy" | "residual"

  export type OrchestrationRunEnded = _Event2<"orchestration.run.ended", {
    runID: OrchestrationRunID
    outcome: OrchestrationOutcome
    reason: OrchestrationEndReason
  }>

  export type OrchestrationRunID = string

  export type OrchestrationRunRecord = {
    id: OrchestrationRunID
    callerSessionID: SessionID
    mission: string
    route: OrchestrationRecordRoute
    outcome?: OrchestrationRecordOutcome
    reason?: OrchestrationEndReason
    directory?: string
    timeCreated: number
  }

  export type OrchestrationRunStarted = _Event2<"orchestration.run.started", {
    runID: OrchestrationRunID
    callerSessionID: SessionID
    mission: string
    route: OrchestrationRoute
    directory?: string
    pick?: OrchestrationPick
  }>

  export type OrchestrationSchemaVersionEncoded = number | null

  export type OrchestrationSha256Hex = string

  export type OrchestrationSignoff = {
    nodeID: OrchestrationNodeIDEncoded
    gate: string
    decision: OrchestrationSignoffDecision
    timeCreated: number
  }

  export type OrchestrationSignoffDecision = "approved" | "rejected"

  export type OrchestrationSkillAllocation = {
    topology: OrchestrationKeelAllocationTopology
    skills: string[]
    isolation?: OrchestrationIsolationMetadata
  }

  export type OrchestrationSpecializedExecutiveDecision = {
    schemaVersion?: OrchestrationSchemaVersionEncoded
    id: OrchestrationExecutiveDecisionID
    objective: string
    complexity: OrchestrationComplexity
    ambiguity: OrchestrationUnitInterval
    confidence: OrchestrationUnitInterval
    reasoningSummary: string
    assumptions: OrchestrationAssumption[]
    openQuestions?: string[]
    clarifyingQuestion?: string
    contractPreview?: OrchestrationContractPreview
    contract?: OrchestrationContract
    executionPolicy?: OrchestrationExecutionPolicy
    correlation?: OrchestrationCorrelation
    provenance?: OrchestrationProvenance
    metadata?: OrchestrationExtensibleMetadata
    timeCreated: number
    mode: "specialized"
    domain: string
    skillAllocation: OrchestrationSkillAllocation
    workloadPack?: string
  }

  export type OrchestrationSteerContractResponse = {
    ok: boolean
    revision: OrchestrationRevision
    decision: OrchestrationExecutiveDecision
    preview: string
    impact: {
      affectedTasks: string[]
      preservedTasks: string[]
      invalidatedArtifacts: string[]
      invalidatedAssumptions: string[]
    }
    conflictReason?: string
  }

  export type OrchestrationTaskID = string

  export type OrchestrationTaskState = "queued" | "allocated" | "executing" | "verifying" | "verified_completion" | "recovery_replanning" | "cancelled"

  export type OrchestrationTaskView = {
    taskID: OrchestrationTaskID
    runID: OrchestrationRunID
    nodeID: OrchestrationNodeIDEncoded
    sessionID?: SessionID
    state: OrchestrationTaskState
    mode: OrchestrationExecutiveMode
    attempt: number
    contractVersion: number
    goal: string
    acceptance: string[]
    writeScope: string[]
    assignedAgentID?: string
    dependencies: OrchestrationTaskID[]
    evidenceIDs: OrchestrationVerificationEvidenceID[]
    history: Array<{
      from: OrchestrationTaskState | null
      to: OrchestrationTaskState
      reason?: string
      at: number | "Infinity" | "-Infinity" | "NaN"
    }>
    checkpointed: boolean
    timeCreated: number | "Infinity" | "-Infinity" | "NaN"
    timeUpdated: number | "Infinity" | "-Infinity" | "NaN"
  }

  export type OrchestrationTemplate = "root" | "lead" | "worker" | "verifier" | "engine"

  export type OrchestrationTemplateRole = "worker" | "lead" | "verifier"

  export type OrchestrationTier = "frontier" | "mid" | "cheap" | "inherit"

  export type OrchestrationUnitInterval = number

  export type OrchestrationVerificationEvidence = {
    schemaVersion?: OrchestrationSchemaVersionEncoded
    id: OrchestrationVerificationEvidenceID
    runID: OrchestrationRunID
    nodeID: OrchestrationNodeIDEncoded
    artifactID?: OrchestrationArtifactRecordID
    taskID?: OrchestrationTaskID
    verifierKind: OrchestrationVerifierKind
    acceptanceCriteria: string[]
    method: string
    verdict: OrchestrationVerificationVerdict
    passed: boolean
    summary: string
    findings: OrchestrationVerificationFinding[]
    supportingRefs: OrchestrationResourceRef[]
    details?: unknown
    verifierModel?: string
    independent: boolean
    confidence?: OrchestrationUnitInterval
    correlation?: OrchestrationCorrelation
    provenance?: OrchestrationProvenance
    metadata?: OrchestrationExtensibleMetadata
    timeCreated: number
  }

  export type OrchestrationVerificationEvidenceID = string

  export type OrchestrationVerificationFinding = {
    severity: OrchestrationVerificationFindingSeverity
    message: string
    criterion?: string
    location?: string
    evidenceRef?: OrchestrationResourceRef
  }

  export type OrchestrationVerificationFindingSeverity = "info" | "warning" | "error" | "critical"

  export type OrchestrationVerificationVerdict = "pass" | "fail" | "inconclusive" | "error"

  export type OrchestrationVerifierEnded = _Event1<"orchestration.verifier.ended", {
    runID: OrchestrationRunID
    sessionID: SessionID
    nodeID: OrchestrationNodeIDEncoded
    pass: boolean
  }>

  export type OrchestrationVerifierKind = "deterministic" | "rubric" | "citation" | "formula" | "render" | "cad" | "computer_use" | "cross_artifact"

  export type OrchestrationVerifierStarted = _Event1<"orchestration.verifier.started", {
    runID: OrchestrationRunID
    sessionID: SessionID
    nodeID: OrchestrationNodeIDEncoded
    parentSessionID: SessionID
  }>

  export type OrchestrationWorkOrder = {
    key: string
    sessionID: SessionID
    nodeID: OrchestrationNodeIDEncoded
    title: string
    steps: string[]
    safety: string[]
    timeCreated: number
  }

  export type OrchestrationWorkOrderIssued = _Event2<"orchestration.work_order.issued", {
    runID: OrchestrationRunID
    key: string
    sessionID: SessionID
    nodeID: OrchestrationNodeIDEncoded
    title: string
    steps: string[]
    safety: string[]
  }>

  export type PacksApplied = {
    name: string
    activated: string[]
    alreadyActive: string[]
    held: string[]
    missing: string[]
  }

  export type PacksEntry = {
    name: string
    description: string
    skills: Array<{
      name: string
      standing: "active" | "library" | "draft" | "disabled" | "missing"
    }>
    mcp: string[]
    ready: boolean
    version?: string | null
    workloads?: string[] | null
    requires?: string[] | null
  }

  export type PairingCode = {
    code: string
    expires_in: number
  }

  export type PairingSession = {
    token: string
  }

  export type PermissionAsked = _Event1<"permission.asked", {
    id: PermissionID
    sessionID: SessionID
    action: string
    resources: string[]
    save?: string[]
    metadata?: Record<string, unknown>
    source?: PermissionSource
    message?: string
  }>

  export type PermissionEffect = "allow" | "deny" | "ask"

  export type PermissionID = string

  export type PermissionReplied = _Event1<"permission.replied", {
    sessionID: SessionID
    requestID: PermissionID
    reply: PermissionReply
  }>

  export type PermissionReply = "once" | "always" | "reject"

  export type PermissionRequest = {
    id: PermissionID
    sessionID: SessionID
    action: string
    resources: string[]
    save?: string[]
    metadata?: Record<string, unknown>
    source?: PermissionSource
    message?: string
  }

  export type PermissionRule = {
    action: string
    resource: string
    effect: PermissionEffect
  }

  export type PermissionRuleset = PermissionRule[]

  export type PermissionSavedID = string

  export type PermissionSavedInfo = {
    id: PermissionSavedID
    projectID: ProjectID
    action: string
    resource: string
    time: {
      created: number
      updated: number
    }
  }

  export type PermissionSource = {
    type: "tool"
    messageID: string
    id: string
  }

  export type PersistentPtyAdded = _Event1<"persistent-pty.added", {
    sessionID: SessionID
    terminal: PersistentPtyInfo
  }>

  export type PersistentPtyHandoff = {
    directory: string
    instanceID: string
    ticket: string
    expiresAt: number | "Infinity" | "-Infinity" | "NaN"
  }

  export type PersistentPtyInfo = {
    id: PtyID
    title: string
    command: string
    args: string[]
    cwd: string
    status: "running" | "exited"
    pid: number
    exitCode?: number
    sessionID: SessionID
    userTitle: string | null
    foregroundProcess: string | null
    size: {
      cols: number
      rows: number
    }
    output: {
      head: number
      tail: number
    }
  }

  export type PersistentPtyReadResult = {
    ptyID: PtyID
    title: string
    cwd: string
    foregroundProcess: string | null
    screen: {
      text: string
      cols: number
      rows: number
      cursor: {
        x: number
        y: number
      }
    }
  }

  export type PersistentPtyRemoved = _Event1<"persistent-pty.removed", {
    sessionID: SessionID
    ptyID: PtyID
  }>

  export type PersistentPtySnapshot = {
    info: PersistentPtyInfo
    text: string
    checkpoint: string
    cursor: {
      x: number
      y: number
    }
  }

  export type PersistentPtyUpdated = _Event1<"persistent-pty.updated", {
    sessionID: SessionID
    terminal: PersistentPtyInfo
  }>

  export type PluginFeatures = {
    server?: true
    tui?: true
    rpc?: true
    gui?: true
  }

  export type PluginGuiBundle = {
    directory: string
    manifest: string
    revision: string
    options: Record<string, unknown>
    files?: PluginGuiFile[]
    filesError?: string
  }

  export type PluginGuiFile = {
    path: string
    content: string
  }

  export type PluginID = string

  export type PluginInfo = {
    id?: PluginID
    source: PluginSource
    features: PluginFeatures
    state: PluginState
  }

  export type PluginSource = {
    type: "builtin"
  } | {
    type: "package"
    target: string
    version?: string
    outdated?: true
    updating?: true
  } | {
    type: "local"
    path: string
    project?: true
  } | {
    type: "sdk"
  }

  export type PluginState = {
    status: "active"
  } | {
    status: "failed"
    error: string
    ref?: string
  }

  export type PluginUpdated = _Event1<"plugin.updated", unknown>

  export type Project = {
    id: ProjectID
    canonical: AbsolutePath
    vcs?: ProjectVcs
    name?: string
    icon?: ProjectIcon
    commands?: ProjectCommands
    time: ProjectTime
    sandboxes: string[]
  }

  export type ProjectCommands = {
    start?: string
  }

  export type ProjectID = string

  export type ProjectIcon = {
    url?: string
    override?: string
    color?: string
  }

  export type ProjectTime = {
    created: number
    updated: number
    active: number
    archived?: number
  }

  export type ProjectUpdated = _Event1<"project.updated", {
    id: ProjectID
    canonical: AbsolutePath
    vcs?: ProjectVcs
    name?: string
    icon?: ProjectIcon
    commands?: ProjectCommands
    time: ProjectTime
    sandboxes: string[]
  }>

  export type ProjectVcs = string

  /** An agent @-mentioned in the prompt, such as @explore, to suggest the model use it. Only the @name in text reaches the model; this records which agent it names and doesn't change the session's own agent. */
  export type PromptAgentAttachment = {
    name: string
    mention?: PromptMention
  }

  export type PromptBase64 = string

  export type PromptFileAttachment = {
    data: PromptBase64
    mime: string
    source: PromptFileSource
    name?: string
    description?: string
    mention?: PromptMention
  }

  export type PromptFileSource = {
    type: "inline"
  } | {
    type: "uri"
    uri: string
  }

  export type PromptInputFileAttachment = {
    uri: string
    source?: PromptFileSource
    name?: string
    description?: string
    mention?: PromptMention
  }

  export type PromptInputSkillAttachment = {
    id: SkillID
    mention?: PromptMention
  }

  export type PromptMention = {
    start: number
    end: number
    text: string
  }

  export type PromptSkillAttachment = {
    id: SkillID
    name: SkillName
    text?: string
    mention?: PromptMention
  }

  export type ProviderCompatibility = {
    reasoningField?: ModelReasoningField
    requireReasoning?: boolean
    maxTokensField?: ModelMaxTokensField
    requireFinishReason?: boolean
    requireAssistantAfterTool?: boolean
    supportsPromptCacheKey?: boolean
    streamUsage?: boolean
    cacheFormat?: ModelCacheFormat
    requireSignature?: boolean
    mediaInput?: ModelMediaInput
  }

  export type ProviderID = string

  export type ProviderInfo = {
    id: ProviderID
    canonical?: ProviderID
    integrationID?: IntegrationID
    name: string
    activation: "auto" | "enabled" | "disabled"
    package: string
    compatibility?: ProviderCompatibility
    settings?: ProviderSettings
    headers?: Record<string, string>
    body?: Record<string, unknown>
    experimental?: {
      identity?: string
    }
  }

  export type ProviderRequest = {
    settings: ProviderSettings
    headers: Record<string, string>
    body: Record<string, unknown>
  }

  export type ProviderSettings = Record<string, unknown>

  export type ProviderUpdated = _Event1<"provider.updated", unknown>

  export type Pty = {
    id: PtyID
    title: string
    command: string
    args: string[]
    cwd: string
    status: "running" | "exited"
    pid: number
    exitCode?: number
  }

  export type PtyCreated = _Event1<"pty.created", {
    info: Pty
  }>

  export type PtyDeleted = _Event1<"pty.deleted", {
    id: PtyID
  }>

  export type PtyExited = _Event1<"pty.exited", {
    id: PtyID
    exitCode: number
  }>

  export type PtyID = string

  export type PtyTicketConnectToken = {
    ticket: string
    expires_in: number
  }

  export type PtyUpdated = _Event1<"pty.updated", {
    info: Pty
  }>

  export type PushBell = {
    level: PushLevel
    until?: number
  }

  export type PushDevice = {
    id: PushDeviceID
    name: string
    platform: PushPlatform
    expiresAt: number
    settings: PushDeviceSettings
    paused: boolean
    sessions: Record<string, PushBell>
    time: {
      created: number
      updated: number
    }
  }

  /** A lowercase canonical UUID chosen by the phone */
  export type PushDeviceID = string

  export type PushDeviceSettings = {
    default: PushLevel
  }

  export type PushInfo = {
    settings: PushSettings
    devices: PushDevice[]
    sessions: Record<string, PushBell>
  }

  export type PushLevel = "all" | "attention" | "none"

  export type PushPlatform = "android" | "ios"

  export type PushRegistered = {
    publicKey: string
  }

  export type PushSettings = {
    paused: boolean
    until?: number
  }

  export type ReferenceGitSource = {
    type: "git"
    repository: string
    branch?: string
  }

  export type ReferenceInfo = {
    name: string
    path: AbsolutePath
    description?: string
    hidden?: boolean
    source: ReferenceSource
  }

  export type ReferenceLocalSource = {
    type: "local"
    path: AbsolutePath
  }

  export type ReferenceSource = ReferenceLocalSource | ReferenceGitSource

  export type ReferenceUpdated = _Event1<"reference.updated", unknown>

  export type RelativePath = string

  export type RpcOutput = {
    output?: unknown
  }

  export type RuntimeClassState = {
    class: RuntimeOperationClass
    running: number
    queued: number
    boosted: boolean
    hold?: RuntimeHold
  }

  export type RuntimeHold = "interactive" | "load" | "capacity" | "halted"

  export type RuntimeOperation = {
    id: string
    class: RuntimeOperationClass
    label: string
    projectID?: string
    status: RuntimeOperationStatus
    progress?: RuntimeProgress
    error?: string
    timeCreated: number
    timeStarted?: number
    timeEnded?: number
  }

  export type RuntimeOperationChanged = _Event1<"runtime.operation.changed", {
    operationID: string
    class: RuntimeOperationClass
    status: RuntimeOperationStatus
    progress?: RuntimeProgress
  }>

  export type RuntimeOperationClass = "interactive" | "foreground" | "verification" | "evolution" | "candidate_build" | "indexing" | "learning" | "consolidation" | "backup"

  export type RuntimeOperationStatus = "queued" | "running" | "done" | "failed" | "cancelled" | "interrupted"

  export type RuntimeProgress = {
    done?: number
    total?: number
    detail?: string
  }

  export type RuntimeStatus = {
    interactive: boolean
    capacity: number
    classes: RuntimeClassState[]
    operations: RuntimeOperation[]
  }

  export type RuntimeViewChanged = _Event1<"runtime.view.changed", {
    sessionID: string
    revision: number
  }>

  export type RuntimeViewState = {
    selectedTab?: string
    panel?: {
      plugin: string
      name: string
      presentation?: "panel" | "fullscreen"
    }
    sidebar?: boolean
    scroll?: number
    inspector?: string
    contextFile?: string
    search?: string
    selected?: {
      kind: string
      id: string
    }
    layout?: string
    focus?: "session" | "right"
    expanded?: string[]
  }

  export type RuntimeViewStateRecord = {
    sessionID: string
    state: RuntimeViewState
    revision: number
  }

  export type RuntimeViewStateWrite = {
    saved: boolean
    record: RuntimeViewStateRecord
  }

  export type ServerInfo = {
    version: string
    pid: number
    hostname?: string | null
    urls: string[]
    paths: {
      tmp: string
    }
    capabilities?: {
      persistentPty?: boolean | null
    } | null
  }

  export type ServerToken = {
    token: string
    scope: ServerTokenScope
    expires_in: number
  }

  export type ServerTokenScope = "full" | "read-only" | "trigger"

  export type SessionAgentSelected = _Event2<"session.agent.selected", {
    sessionID: SessionID
    agent: AgentID
    previous?: AgentID
  }>

  export type SessionArchived = _Event2<"session.archived", {
    sessionID: SessionID
  }>

  export type SessionAssetAdded = _Event1<"session.asset.added", {
    sessionID: SessionID
    asset: SessionAssetInfo
  }>

  export type SessionAssetCounts = {
    image: number
    video: number
    audio: number
    document: number
  }

  export type SessionAssetInfo = {
    id: string
    sessionID: SessionID
    messageID: SessionMessageID
    callID?: string
    source: SessionAssetSource
    type: SessionAssetType
    mime: string
    name?: string
    key: string
    blobID?: BlobID
    path?: string
    environmentID?: string
    bytes?: number
    size?: BlobSize
    durationMs?: number
    text?: string
    time: SessionAssetTime
  }

  /** Opaque pagination cursor returned as cursor.next in the previous response. */
  export type SessionAssetListCursor = string

  export type SessionAssetListResponse = {
    data: SessionAssetInfo[]
    cursor: {
      next?: SessionAssetListCursor | null
    }
    counts?: SessionAssetCounts | null
  }

  export type SessionAssetRemoved = _Event1<"session.asset.removed", {
    sessionID: SessionID
    assetID: string
  }>

  /** Where it came from: a user attachment (inline, or sent as a path), a tool's output (a file it returned, or a document the read tool read), an image or video generation, a file a finished reply names, or a file the write tool wrote. */
  export type SessionAssetSource = "user" | "tool" | "generated" | "reply" | "written"

  export type SessionAssetTime = {
    created: number
    updated: number
  }

  /** document is a PDF, office, iWork, OpenDocument, EPUB, RTF or ZIP file. Text files, as Markdown, plain text and code, are not assets. */
  export type SessionAssetType = "image" | "video" | "audio" | "document"

  export type SessionAssetUpdated = _Event1<"session.asset.updated", {
    sessionID: SessionID
    asset: SessionAssetInfo
  }>

  export type SessionCapabilityBlocked = _Event2<"session.capability.blocked", {
    sessionID: SessionID
    blockID: string
    callID?: string
    tool?: string
    kind: "approval" | "credential" | "connection" | "unloaded" | "other"
    summary: string
    permission?: {
      action: string
      resources: string[]
    }
  }>

  export type SessionCapabilityResolved = _Event2<"session.capability.resolved", {
    sessionID: SessionID
    blockID: string
    outcome: "granted" | "denied" | "cancelled"
  }>

  export type SessionClauseUpdated = _Event2<"session.clause.updated", {
    sessionID: SessionID
    clauseID: string
    text?: string
    status: "open" | "satisfied" | "waived"
    evidence?: string
  }>

  export type SessionCompactionDelta = _Event1<"session.compaction.delta", {
    sessionID: SessionID
    text: string
  }>

  export type SessionCompactionEnded = _Event2<"session.compaction.ended", {
    sessionID: SessionID
    reason: "auto" | "manual"
    model?: ModelRef
    credentialID?: CredentialID
    native?: SessionMessageNative
    text: string
    cost?: MoneyUSD
    tokens?: TokenUsageInfo
  }>

  export type SessionCompactionFailed = _Event2<"session.compaction.failed", {
    sessionID: SessionID
    reason: "auto" | "manual"
    error: SessionStructuredError
    inputID?: SessionMessageID
    cost?: MoneyUSD
    tokens?: TokenUsageInfo
  }>

  export type SessionCompactionStarted = _Event2<"session.compaction.started", {
    sessionID: SessionID
    reason: "auto" | "manual"
    inputID?: SessionMessageID
  }>

  export type SessionContextUsageBucket = {
    id: SessionContextUsageBucketID
    tokens: number
    count: number
    items: SessionContextUsageBucketItem[]
    inTok?: number
    outTok?: number
  }

  export type SessionContextUsageBucketID = "codemode" | "files" | "shell" | "agents" | "media" | "compaction" | "notices" | "skills" | "agents_global" | "agents_local" | "mcp" | "cm_catalog" | "baseline" | "reasoning" | "chat"

  export type SessionContextUsageBucketItem = {
    id: string
    label: string
    tokens: number
    chars: number
    ref?: SessionContextUsageItemRef
    inTok?: number
    outTok?: number
  }

  export type SessionContextUsageCache = {
    last: SessionContextUsageCacheTokens
    session: SessionContextUsageCacheTokens
    misses: number
  }

  export type SessionContextUsageCacheTokens = {
    input: number
    cacheRead: number
    cacheWrite: number
  }

  export type SessionContextUsageInfo = {
    sessionID: SessionID
    throughSeq: number
    compacted: boolean
    compactionCount: number
    estimatedTotal: number
    window: SessionContextUsageWindow
    cache: SessionContextUsageCache
    media: SessionContextUsageMedia
    prompt: SessionContextUsagePrompt
    buckets: SessionContextUsageBucket[]
    steps: SessionContextUsageStep[]
  }

  export type SessionContextUsageItemRef = {
    kind: SessionContextUsageItemRefKind
    source?: string
    messageID?: SessionMessageID
    partID?: string
    index?: number
    name?: string
    toolName?: string
  }

  export type SessionContextUsageItemRefKind = "system" | "tools" | "instruction" | "message" | "part" | "compaction"

  export type SessionContextUsageMedia = {
    count: number
    bytes: number
    dims?: SessionContextUsageMediaDim[]
  }

  export type SessionContextUsageMediaDim = {
    width: number
    height: number
    mime: string
  }

  export type SessionContextUsagePrompt = {
    source: SessionContextUsagePromptSource
    system: SessionContextUsagePromptPart[]
    tools: SessionContextUsagePromptPart[]
  }

  export type SessionContextUsagePromptPart = {
    label: string
    source: string
    chars: number
    tokens: number
    text?: string
  }

  export type SessionContextUsagePromptSource = "live" | "estimated"

  export type SessionContextUsageRawInfo = {
    sessionID: SessionID
    throughSeq: number
    source: SessionContextUsagePromptSource
    model?: ModelRef
    measuredPrompt: number
    parts: SessionContextUsageRawPart[]
  }

  export type SessionContextUsageRawPart = {
    index: number
    slot: SessionContextUsageRawSlot
    wire: string
    role: SessionContextUsageRawRole
    category: SessionContextUsageBucketID
    title: string
    chars: number
    tokens: number
    offsetTokens: number
    meta?: string
    ref?: SessionContextUsageItemRef
    text?: string
  }

  export type SessionContextUsageRawRole = "system" | "tools" | "user" | "assistant" | "tool"

  export type SessionContextUsageRawSlot = "system" | "tools" | "messages"

  export type SessionContextUsageStep = {
    seq: number
    messageID: SessionMessageID
    prompt: number
    input: number
    output: number
    reasoning: number
    cacheRead: number
    cacheWrite: number
    delta: number
    primary?: SessionContextUsageBucketID
    label: string
  }

  export type SessionContextUsageWindow = {
    measured: number
    limit: number
    compactionTrigger?: number
    reserve?: number
    lastOutput: number
    lastReasoning: number
    model?: ModelRef
  }

  export type SessionContinued = _Event2<"session.continued", {
    sessionID: SessionID
    from: SessionID
  }>

  export type SessionCreated = _Event2<"session.created", {
    sessionID: SessionID
    projectID: ProjectID
    location: ApiLocationRef
    subpath?: RelativePath
    parentID?: SessionID
    slug: string
    title?: string
    agent?: AgentID
    model?: ModelRef
    metadata?: SessionMetadata
    permissions?: PermissionRuleset
    version: string
  }>

  export type SessionDeleted = _Event3<"session.deleted", {
    sessionID: SessionID
  }>

  export type SessionExecutionFailed = _Event2<"session.execution.failed", {
    sessionID: SessionID
    error: SessionStructuredError
  }>

  export type SessionExecutionInterrupted = _Event2<"session.execution.interrupted", {
    sessionID: SessionID
    reason: "user" | "shutdown" | "superseded" | "inactivity"
  }>

  export type SessionExecutionStarted = _Event2<"session.execution.started", {
    sessionID: SessionID
  }>

  export type SessionExecutionSucceeded = _Event2<"session.execution.succeeded", {
    sessionID: SessionID
  }>

  export type SessionForkBoundary = {
    type: "before"
    messageID: SessionMessageID
  } | {
    type: "through"
    messageID: SessionMessageID
  }

  export type SessionForked = _Event3<"session.forked", {
    sessionID: SessionID
    parentID: SessionID
    boundary: SessionForkBoundary
    instructions?: Record<string, unknown>
    instructionEntries?: InstructionEntrySnapshot
    worker?: {
      parentID?: SessionID
      title: string
      permissions: PermissionRuleset
    }
  }>

  export type SessionID = string

  export type SessionIdle = _Event1<"session.idle", {
    sessionID: SessionID
  }>

  export type SessionInboxCancelled = _Event2<"session.inbox.cancelled", {
    sessionID: SessionID
    inboxID: SessionMessageID
  }>

  export type SessionInboxCompaction = {
    id: SessionMessageID
    sessionID: SessionID
    time: {
      created: number
    }
    type: "compaction"
    payload: SessionInboxCompactionPayload
    delivery: SessionInboxDelivery
  }

  export type SessionInboxCompactionPayload = unknown

  export type SessionInboxDelivered = _Event2<"session.inbox.delivered", {
    sessionID: SessionID
    inboxID: SessionMessageID
  }>

  /** steer delivers before the agent's next model call, even mid-work. queue waits until the agent finishes its current work, then delivers one queued item at a time. Sending defaults to steer. */
  export type SessionInboxDelivery = "steer" | "queue"

  export type SessionInboxDeliveryChanged = _Event2<"session.inbox.delivery.changed", {
    sessionID: SessionID
    inboxID: SessionMessageID
    delivery: SessionInboxDelivery
  }>

  export type SessionInboxEnqueued = _Event2<"session.inbox.enqueued", {
    sessionID: SessionID
    inboxID: SessionMessageID
    item: SessionInboxItem
  }>

  export type SessionInboxInfo = SessionInboxUser | SessionInboxSynthetic | SessionInboxCompaction | SessionInboxMove

  export type SessionInboxItem = {
    type: "user"
    payload: SessionInboxUserPayload
    delivery: SessionInboxDelivery
  } | {
    type: "synthetic"
    payload: SessionInboxSyntheticPayload
    delivery: SessionInboxDelivery
  } | {
    type: "compaction"
    payload: SessionInboxCompactionPayload
    delivery: SessionInboxDelivery
  } | {
    type: "move"
    payload: SessionInboxMovePayload1
    delivery: SessionInboxDelivery
  }

  export type SessionInboxMove = {
    id: SessionMessageID
    sessionID: SessionID
    time: {
      created: number
    }
    type: "move"
    delivery: SessionInboxDelivery
    payload: SessionInboxMovePayload
  }

  export type SessionInboxMovePayload = {
    projectID: ProjectID
    subpath?: RelativePath
    location: LocationPublicRef
  }

  export type SessionInboxMovePayload1 = {
    location: ApiLocationRef
    projectID: ProjectID
    subpath?: RelativePath
  }

  export type SessionInboxSynthetic = {
    id: SessionMessageID
    sessionID: SessionID
    time: {
      created: number
    }
    type: "synthetic"
    payload: SessionInboxSyntheticPayload
    delivery: SessionInboxDelivery
  }

  export type SessionInboxSyntheticPayload = {
    text: string
    description?: string
    metadata?: Record<string, unknown>
  }

  export type SessionInboxUser = {
    id: SessionMessageID
    sessionID: SessionID
    time: {
      created: number
    }
    type: "user"
    payload: SessionInboxUserPayload
    delivery: SessionInboxDelivery
  }

  export type SessionInboxUserPayload = {
    text: string
    files?: PromptFileAttachment[]
    agents?: PromptAgentAttachment[]
    skills?: PromptSkillAttachment[]
    metadata?: Record<string, unknown>
  }

  export type SessionInfo = {
    id: SessionID
    parentID?: SessionID
    fork?: {
      sessionID: SessionID
      boundary: SessionForkBoundary
    }
    projectID: ProjectID
    agent?: AgentID
    model?: ModelRef
    cost: MoneyUSD
    unpricedTokens?: number
    tokens: TokenUsageInfo
    outcome?: "succeeded" | "failed" | "interrupted"
    time: {
      created: number
      updated: number
      busy?: number
      idle?: number
      viewed?: number
      archived?: number
    }
    title?: string
    subpath?: RelativePath
    metadata?: SessionMetadata
    permissions?: PermissionRuleset
    revert?: SessionRevert
    location: LocationPublicRef
  }

  export type SessionInstructionsUpdated = _Event3<"session.instructions.updated", {
    sessionID: SessionID
    delta: Record<string, InstructionHash | "removed">
    text?: string
  }>

  export type SessionInterruptResponse = {
    interrupted: boolean
  }

  export type SessionMessageAgentSelected = {
    id: SessionMessageID
    metadata?: Record<string, unknown>
    time: {
      created: number
    }
    type: "agent-switched"
    agent: AgentID
    previous?: AgentID
  }

  export type SessionMessageAssistant = {
    id: SessionMessageID
    metadata?: Record<string, unknown>
    time: {
      created: number
      firstToken?: number
      streamed?: number
      completed?: number
    }
    type: "assistant"
    agent: AgentID
    model: ModelRef
    credentialID?: CredentialID
    content: Array<SessionMessageAssistantText | SessionMessageAssistantReasoning | SessionMessageAssistantTool>
    snapshot?: {
      start?: SnapshotID
      end?: SnapshotID
      files?: RelativePath[]
    }
    finish?: "stop" | "length" | "tool-calls" | "content-filter" | "error" | "unknown"
    rawFinish?: string
    native?: SessionMessageNative
    cost?: MoneyUSD
    unpriced?: true
    tokens?: TokenUsageInfo
    error?: SessionStructuredError
    retry?: SessionMessageAssistantRetry
  }

  export type SessionMessageAssistantReasoning = {
    type: "reasoning"
    text: string
    native?: SessionMessageNative
    time?: {
      created: number
      completed?: number
    }
  }

  export type SessionMessageAssistantRetry = {
    attempt: number
    at: number
    error: SessionStructuredError
  }

  export type SessionMessageAssistantText = {
    type: "text"
    text: string
    native?: SessionMessageNative
  }

  export type SessionMessageAssistantTool = {
    type: "tool"
    id: string
    name: string
    executed?: boolean
    native?: SessionMessageNative
    state: SessionMessageToolStateStreaming | SessionMessageToolStateRunning | SessionMessageToolStateCompleted | SessionMessageToolStateError
    time: {
      created: number
      ran?: number
      completed?: number
    }
  }

  export type SessionMessageCompaction = SessionMessageCompactionRunning | SessionMessageCompactionCompleted | SessionMessageCompactionFailed

  export type SessionMessageCompactionCompleted = {
    type: "compaction"
    id: SessionMessageID
    metadata?: Record<string, unknown>
    time: {
      created: number
    }
    status: "completed"
    reason: "auto" | "manual"
    model?: ModelRef
    credentialID?: CredentialID
    native?: SessionMessageNative
    summary: string
    cost?: MoneyUSD
    tokens?: TokenUsageInfo
  }

  export type SessionMessageCompactionFailed = {
    type: "compaction"
    id: SessionMessageID
    metadata?: Record<string, unknown>
    time: {
      created: number
    }
    status: "failed"
    reason: "auto" | "manual"
    error: SessionStructuredError
    cost?: MoneyUSD
    tokens?: TokenUsageInfo
  }

  export type SessionMessageCompactionRunning = {
    type: "compaction"
    id: SessionMessageID
    metadata?: Record<string, unknown>
    time: {
      created: number
    }
    status: "running"
    reason: "auto" | "manual"
    summary: string
  }

  export type SessionMessageID = string

  export type SessionMessageIdle = {
    id: SessionMessageID
    metadata?: Record<string, unknown>
    time: {
      created: number
    }
    type: "idle"
    outcome: "succeeded" | "failed" | "interrupted"
    error?: SessionStructuredError
  }

  export type SessionMessageInfo = SessionMessageAgentSelected | SessionMessageModelSelected | SessionMessageLocationSwitched | SessionMessageUser | SessionMessageSynthetic | SessionMessageSystem | SessionMessageSkill | SessionMessageShell | SessionMessageAssistant | SessionMessageCompaction | SessionMessageIdle

  export type SessionMessageLocationSwitched = {
    id: SessionMessageID
    metadata?: Record<string, unknown>
    time: {
      created: number
    }
    type: "location-switched"
    projectID?: ProjectID
    subpath?: RelativePath
    location: LocationPublicRef
    previous?: {
      location: LocationPublicRef
      projectID?: ProjectID
      subpath?: RelativePath
    } | null
  }

  export type SessionMessageModelSelected = {
    id: SessionMessageID
    metadata?: Record<string, unknown>
    time: {
      created: number
    }
    type: "model-switched"
    model: ModelRef
    previous?: ModelRef
  }

  export type SessionMessageNative = Record<string, unknown>

  export type SessionMessageShell = {
    id: SessionMessageID
    metadata?: Record<string, unknown>
    time: {
      created: number
      completed?: number
    }
    type: "shell"
    shellID: ShellID
    command: string
    status: "running" | "exited" | "timeout" | "killed"
    exit?: number | "Infinity" | "-Infinity" | "NaN"
    output?: {
      output: string
      cursor: number
      size: number
      truncated: boolean
    }
  }

  export type SessionMessageSkill = {
    id: SessionMessageID
    metadata?: Record<string, unknown>
    time: {
      created: number
    }
    type: "skill"
    skill: SkillID
    name: SkillName
    text: string
  }

  export type SessionMessageSynthetic = {
    id: SessionMessageID
    metadata?: Record<string, unknown>
    time: {
      created: number
    }
    text: string
    description?: string
    type: "synthetic"
  }

  export type SessionMessageSystem = {
    id: SessionMessageID
    metadata?: Record<string, unknown>
    time: {
      created: number
    }
    type: "system"
    text: string
    description?: string
  }

  export type SessionMessageToolStateCompleted = {
    status: "completed"
    input: Record<string, unknown>
    content: [ToolContent, ...ToolContent[]]
    metadata?: Record<string, unknown>
  }

  export type SessionMessageToolStateError = {
    status: "error"
    input: Record<string, unknown>
    error: SessionStructuredError
    content?: [ToolContent, ...ToolContent[]]
    metadata?: Record<string, unknown>
  }

  export type SessionMessageToolStateRunning = {
    status: "running"
    input: Record<string, unknown>
    metadata: Record<string, unknown>
    data?: unknown
  }

  export type SessionMessageToolStateStreaming = {
    status: "streaming"
    input: string
  }

  export type SessionMessageUser = {
    id: SessionMessageID
    metadata?: Record<string, unknown>
    time: {
      created: number
    }
    text: string
    files?: PromptFileAttachment[]
    agents?: PromptAgentAttachment[]
    skills?: PromptSkillAttachment[]
    type: "user"
  }

  export type SessionMessagesResponse = {
    data: SessionMessageInfo[]
    cursor: {
      previous?: string | null
      next?: string | null
    }
  }

  export type SessionMetadata = Record<string, unknown>

  export type SessionMetadataUpdated = _Event2<"session.metadata.updated", {
    sessionID: SessionID
    metadata: SessionMetadata
  }>

  export type SessionModelSelected = _Event2<"session.model.selected", {
    sessionID: SessionID
    model: ModelRef
    previous?: ModelRef
  }>

  export type SessionMoved = _Event2<"session.moved", {
    sessionID: SessionID
    location: ApiLocationRef
    projectID: ProjectID
    subpath?: RelativePath
  }>

  export type SessionPermissions = _Event2<"session.permissions", {
    sessionID: SessionID
    permissions: PermissionRuleset
  }>

  export type SessionReasoningDelta = _Event1<"session.reasoning.delta", {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    ordinal: number
    delta: string
  }>

  export type SessionReasoningEnded = _Event2<"session.reasoning.ended", {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    ordinal: number
    text: string
    native?: SessionMessageNative
  }>

  export type SessionReasoningStarted = _Event2<"session.reasoning.started", {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    ordinal: number
    native?: SessionMessageNative
  }>

  export type SessionRenamed = _Event2<"session.renamed", {
    sessionID: SessionID
    title: string
  }>

  export type SessionRetryScheduled = _Event2<"session.retry.scheduled", {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    attempt: number
    at: number
    error: SessionStructuredError
  }>

  export type SessionRevert = {
    messageID: SessionMessageID
    partID?: string
    snapshot?: SnapshotID
    files?: FileDiffInfo[]
  }

  export type SessionRevertCleared = _Event2<"session.revert.cleared", {
    sessionID: SessionID
  }>

  export type SessionRevertCommitted = _Event2<"session.revert.committed", {
    sessionID: SessionID
    to: SessionMessageID
  }>

  export type SessionRevertStaged = _Event2<"session.revert.staged", {
    sessionID: SessionID
    revert: SessionRevert
  }>

  export type SessionShellEnded = _Event2<"session.shell.ended", {
    sessionID: SessionID
    shell: ShellInfo
    output: {
      output: string
      cursor: number
      size: number
      truncated: boolean
    }
  }>

  export type SessionShellStarted = _Event2<"session.shell.started", {
    sessionID: SessionID
    shell: ShellInfo
  }>

  export type SessionSkillActivated = _Event2<"session.skill.activated", {
    sessionID: SessionID
    id: SkillID
    name: SkillName
    text: string
  }>

  export type SessionStatsActivity = {
    date: string
    steps: number
  }

  export type SessionStatsInfo = {
    range: {
      from: number
      to: number
    }
    sessions: number
    subagents: number
    prompts: number
    steps: number
    tokens: TokenUsageInfo
    cost: MoneyUSD
    unpricedTokens?: number
    tools: SessionStatsTools
    activeDays: number
    streak: number
    activity: SessionStatsActivity[]
    models: SessionStatsModelUsage[]
  }

  export type SessionStatsModelUsage = {
    model: ModelRef
    steps: number
    tokens: TokenUsageInfo
    cost: MoneyUSD
    unpricedTokens?: number
  }

  export type SessionStatsToolTotals = {
    calls: number
    succeeded: number
    failed: number
    unfinished: number
  }

  export type SessionStatsToolUsage = {
    name: string
    calls: number
    succeeded: number
    failed: number
    unfinished: number
    durationP50?: number
  }

  export type SessionStatsTools = {
    mode: "none"
  } | {
    mode: "summary"
    totals: SessionStatsToolTotals
  } | {
    mode: "detail"
    totals: SessionStatsToolTotals
    usage: SessionStatsToolUsage[]
  }

  export type SessionStatusUpdated = _Event1<"session.status", {
    sessionID: SessionID
    status: ApiSessionStatus
  }>

  export type SessionStepEnded = _Event2<"session.step.ended", {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    finish: "stop" | "length" | "tool-calls" | "content-filter" | "error" | "unknown"
    rawFinish?: string
    native?: SessionMessageNative
    cost: MoneyUSD
    unpriced?: true
    tokens: TokenUsageInfo
    snapshot?: SnapshotID
    files?: RelativePath[]
  }>

  export type SessionStepFailed = _Event2<"session.step.failed", {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    error: SessionStructuredError
    finish?: "content-filter"
    rawFinish?: string
    native?: SessionMessageNative
    cost?: MoneyUSD
    unpriced?: true
    tokens?: TokenUsageInfo
    snapshot?: SnapshotID
    files?: RelativePath[]
  }>

  export type SessionStepFirstToken = _Event2<"session.step.first-token", {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
  }>

  export type SessionStepStarted = _Event2<"session.step.started", {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    agent: AgentID
    model: ModelRef
    credentialID?: CredentialID
    snapshot?: SnapshotID
    started: number
    harness?: {
      version: string
      flags: string[]
    }
  }>

  export type SessionStepStreamed = _Event2<"session.step.streamed", {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
  }>

  export type SessionStructuredError = {
    type: string
    message: string
    status?: number
    response?: {
      body: string
    }
    retryAfterMs?: number
  }

  export type SessionSynthetic = _Event2<"session.synthetic", {
    sessionID: SessionID
    text: string
    description?: string
    metadata?: Record<string, unknown>
  }>

  export type SessionTextDelta = _Event1<"session.text.delta", {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    ordinal: number
    delta: string
  }>

  export type SessionTextEnded = _Event2<"session.text.ended", {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    ordinal: number
    text: string
    native?: SessionMessageNative
  }>

  export type SessionTextStarted = _Event2<"session.text.started", {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    ordinal: number
  }>

  export type SessionToolCalled = _Event2<"session.tool.called", {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    id: string
    input: Record<string, unknown>
    executed: boolean
    native?: SessionMessageNative
  }>

  export type SessionToolDurable = _Event2<"session.tool.durable", {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    id: string
    data: unknown
  }>

  export type SessionToolFailed = _Event3<"session.tool.failed", {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    id: string
    error: SessionStructuredError
    content?: [ToolContent, ...ToolContent[]]
    metadata?: Record<string, unknown>
    executed: boolean
    native?: SessionMessageNative
  }>

  export type SessionToolInputDelta = _Event1<"session.tool.input.delta", {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    id: string
    delta: string
  }>

  export type SessionToolInputEnded = _Event2<"session.tool.input.ended", {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    id: string
    text: string
  }>

  export type SessionToolInputStarted = _Event2<"session.tool.input.started", {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    id: string
    name: string
  }>

  export type SessionToolProgress = _Event1<"session.tool.progress", {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    id: string
    metadata: Record<string, unknown>
  }>

  export type SessionToolSuccess = _Event3<"session.tool.success", {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    id: string
    content: [ToolContent, ...ToolContent[]]
    metadata?: Record<string, unknown>
    executed: boolean
    native?: SessionMessageNative
  }>

  export type SessionTransferData = {
    info: SessionInfo
    messages: SessionMessageInfo[]
  }

  export type SessionUnarchived = _Event2<"session.unarchived", {
    sessionID: SessionID
  }>

  export type SessionUsageUpdated = _Event1<"session.usage.updated", {
    sessionID: SessionID
    cost: MoneyUSD
    unpricedTokens?: number
    tokens: TokenUsageInfo
  }>

  export type SessionViewed = _Event2<"session.viewed", {
    sessionID: SessionID
    idle: number
  }>

  /** Opaque pagination cursor returned as cursor.previous or cursor.next in the previous response. */
  export type SessionsCursor = string

  export type SessionsResponse = {
    data: SessionInfo[]
    cursor: {
      previous?: SessionsCursor | null
      next?: SessionsCursor | null
    }
  }

  export type SetupBundle = {
    version: 1
    exportedAt: string
    credentialsIncluded: false
    config: Record<string, unknown>
    skills: Array<{
      name: string
      sourceUrl?: string | null
      sha256: string
    }>
    recipes: Array<{
      name: string
      markdown: string
    }>
    memoryNotes: Array<{
      key: string
      scope: string
      content: string
    }>
  }

  export type ShellCreated = _Event1<"shell.created", {
    info: ShellInfo
  }>

  export type ShellDeleted = _Event1<"shell.deleted", {
    id: ShellID
  }>

  export type ShellExited = _Event1<"shell.exited", {
    id: ShellID
    exit?: number
    status: "running" | "exited" | "timeout" | "killed"
  }>

  export type ShellID = string

  export type ShellInfo = {
    id: ShellID
    status: "running" | "exited" | "timeout" | "killed"
    command: string
    cwd: string
    shell: string
    file: string
    pid?: number
    exit?: number
    signal?: string
    metadata: Record<string, unknown>
    time: {
      started: number
      completed?: number
    }
  }

  export type SkillID = string

  export type SkillInfo = {
    id: SkillID
    name: SkillName
    description?: string
    autoinvoke?: boolean
    path: AbsolutePath
    content: string
  }

  export type SkillName = string

  export type SkillPoolEntry = {
    name: string
    hash: string
    source: string
    state: "active" | "library" | "disabled" | "draft"
    chosen: boolean
    importedAt: number | "Infinity" | "-Infinity" | "NaN"
    loads: number | "Infinity" | "-Infinity" | "NaN"
    passed: number | "Infinity" | "-Infinity" | "NaN"
    judged: number | "Infinity" | "-Infinity" | "NaN"
    conflicts: string[]
  }

  export type SkillUpdated = _Event1<"skill.updated", unknown>

  export type SnapshotID = string

  export type SpaceChange = {
    space: SpaceName
    key: SpaceKey
    value: SpaceValue | null
  }

  /** Covers this write and every change of the space before it. */
  export type SpaceCursor = string

  export type SpaceCursor1 = string

  /** Covers every change up to this page; save it to subscribe or sync from. */
  export type SpaceCursor2 = string

  export type SpaceDelta = {
    type: "delta"
    space: SpaceName
    epoch: SpaceEpoch
    revision: SpaceRevision
    entries: SpaceEntry[]
    cursor: SpaceCursor2
    next?: SpaceCursor1
    deleted: SpaceKey[]
  }

  export type SpaceEntry = {
    key: SpaceKey
    value: SpaceValue
  }

  export type SpaceEpoch = string

  export type SpaceKey = string

  /** Client-chosen namespace: 1-128 letters, digits, '.', '_' or '-'. */
  export type SpaceName = string

  export type SpacePage = SpaceSnapshot | SpaceDelta

  export type SpaceRevision = number

  export type SpaceSnapshot = {
    type: "snapshot"
    space: SpaceName
    epoch: SpaceEpoch
    revision: SpaceRevision
    entries: SpaceEntry[]
    cursor: SpaceCursor2
    next?: SpaceCursor1
  }

  export type SpaceValue = string

  export type TokenUsageInfo = {
    input: number
    output: number
    reasoning: number
    cache: {
      read: number
      write: number
    }
  }

  export type ToolContent = ToolTextContent | ToolFileContent

  export type ToolFileContent = {
    type: "file"
    uri: string
    mime: string
    name?: string | null
  }

  export type ToolFreeformFormat = "text" | "regex" | "lark"

  export type ToolTextContent = {
    type: "text"
    text: string
  }

  export type TuiCommandExecute = _Event1<"tui.command.execute", {
    command: "session.list" | "session.new" | "session.interrupt" | "session.background" | "session.compact" | "session.page.up" | "session.page.down" | "session.line.up" | "session.line.down" | "session.half.page.up" | "session.half.page.down" | "session.first" | "session.last" | "prompt.clear" | "prompt.submit" | "agent.cycle" | string
  }>

  export type TuiPromptAppend = _Event1<"tui.prompt.append", {
    text: string
  }>

  export type TuiSessionSelect = _Event1<"tui.session.select", {
    sessionID: SessionID
  }>

  export type TuiToastShow = _Event1<"tui.toast.show", {
    title?: string
    message: string
    variant: "info" | "success" | "warning" | "error"
    duration?: number | null
  }>

  export type UsageLimitsBudget = {
    id: string
    limit: MoneyUSD
    spent: MoneyUSD
    scope: "each" | "combined"
    per: "set" | "model"
    coverage: "all" | "models"
    models: UsageLimitsBudgetModel[]
    vendors: string[]
    inputPriceAtLeast?: MoneyUSDPerMillionTokens
    picked: boolean
    shared: boolean
    resetsAt: number
  }

  export type UsageLimitsBudgetModel = {
    providerID: ProviderID
    modelID: string
    name: string
    spent?: MoneyUSD
  }

  export type UsageLimitsGo = {
    rolling: UsageLimitsMeter
    weekly: UsageLimitsMeter
    monthly: UsageLimitsMeter
  }

  export type UsageLimitsInfo = {
    workspace: {
      id: string
      name?: string
      usageURL: string
    }
    go?: UsageLimitsGo
    budgets: UsageLimitsBudget[]
  }

  export type UsageLimitsMeter = {
    percent: number
    limited: boolean
    resetsAt: number
  }

  export type V2Event = LocationShutdown | ModelsDevRefreshed | CredentialUpdated | CredentialSwitched | IntegrationUpdated | ProviderUpdated | ModelUpdated | AgentUpdated | SessionCreated | SessionAgentSelected | SessionModelSelected | SessionMoved | SessionRenamed | SessionMetadataUpdated | SessionPermissions | SessionContinued | SessionViewed | SessionArchived | SessionUnarchived | SessionUsageUpdated | SessionDeleted | SessionForked | SessionInboxDelivered | SessionInboxEnqueued | SessionInboxCancelled | SessionInboxDeliveryChanged | SessionExecutionStarted | SessionExecutionSucceeded | SessionExecutionFailed | SessionExecutionInterrupted | SessionInstructionsUpdated | SessionSynthetic | SessionSkillActivated | SessionShellStarted | SessionShellEnded | SessionStepStarted | SessionStepFirstToken | SessionStepStreamed | SessionStepEnded | SessionStepFailed | SessionTextStarted | SessionTextDelta | SessionTextEnded | SessionReasoningStarted | SessionReasoningDelta | SessionReasoningEnded | SessionToolInputStarted | SessionToolInputDelta | SessionToolInputEnded | SessionToolCalled | SessionToolDurable | SessionToolProgress | SessionToolSuccess | SessionToolFailed | SessionRetryScheduled | SessionCompactionStarted | SessionCompactionDelta | SessionCompactionEnded | SessionCompactionFailed | SessionRevertStaged | SessionRevertCleared | SessionRevertCommitted | SessionCapabilityBlocked | SessionCapabilityResolved | SessionClauseUpdated | FilesystemChanged | ReferenceUpdated | PermissionAsked | PermissionReplied | PluginUpdated | ProjectUpdated | WorktreeUpdated | WorktreeResolved | CommandUpdated | ConfigUpdated | SkillUpdated | PtyCreated | PtyUpdated | PtyExited | PtyDeleted | PersistentPtyAdded | PersistentPtyRemoved | PersistentPtyUpdated | ShellCreated | ShellExited | ShellDeleted | ExperimentalJobUpdated | FormCreated | FormReplied | FormCancelled | WebsearchUpdated | ExperimentalPushUpdated | ArtifactUpdated | SessionAssetAdded | SessionAssetUpdated | SessionAssetRemoved | SessionStatusUpdated | SessionIdle | TuiPromptAppend | TuiCommandExecute | TuiToastShow | TuiSessionSelect | InstallationUpdated | InstallationUpdateAvailable | VcsBranchUpdated | McpStatusChanged | McpResourcesChanged | ExperimentalMcpEvent | OrchestrationRunStarted | OrchestrationNodeStarted | OrchestrationNodePromoted | OrchestrationNodeRecovered | OrchestrationNodeTainted | OrchestrationNodeEnded | OrchestrationVerifierStarted | OrchestrationVerifierEnded | OrchestrationRunEnded | OrchestrationLessonRecorded | OrchestrationLessonsPruned | OrchestrationNodeSigned | OrchestrationWorkOrderIssued | BlackboardWritten | BlackboardPromoted | BlackboardSuperseded | BlackboardContradiction | ArtifactRegistered | ArtifactInvalidated | ArtifactVerified | ArtifactRegenerationRequested | ArtifactRemoved | ExecutiveDecided | ExecutiveContractRevised | ContextAssembled | ContextCompacted | ContextTransferred | ContextConflict | HarnessSkillLoaded | HarnessActionDecided | HarnessChangeRecorded | HarnessVerdictRecorded | HarnessAutomationRan | HarnessLaptopControl | HarnessBudgetThreshold | HarnessVersionRecorded | HarnessSkillAdmitted | HarnessUpdated | LearningJobChanged | LearningProcedureChanged | RuntimeOperationChanged | RuntimeViewChanged | EvolutionMissionChanged | EvolutionStepChanged | EvolutionReleaseChanged | ControlStopFinished | ControlHaltChanged | ControlBackupChanged | ControlConnectivityChanged | ExperimentalSpaceResync | ExperimentalSpaceUpdated | ExperimentalSpaceDeleted | V2EventRpc | V2EventServerConnected

  export type V2EventRpc = {
    id: EventID
    created: number
    metadata?: Record<string, unknown> | null
    type: string
    location: LocationPublicRef
    data: Record<string, unknown>
  }

  export type V2EventServerConnected = _Event4<"server.connected", {
    stream?: string | null
  }>

  export type VcsBase = {
    name: string
    ref: string
    source: "reflog" | "default"
  }

  export type VcsBranch = {
    current?: string
    default?: string
  }

  export type VcsBranchList = string[]

  export type VcsBranchUpdated = _Event1<"vcs.branch.updated", {
    branch?: string
  }>

  export type VcsFileStatus = {
    file: string
    additions: number
    deletions: number
    status: "added" | "deleted" | "modified"
  }

  export type VcsInfo = {
    provider?: string
    branch: VcsBranch
  }

  export type VersionsEntry = {
    id: string
    parent: string | null
    kind: "code" | "skill" | "mcp" | "plugin" | "config" | "flag" | "rollback"
    what: string
    why: string
    madeBy: string
    snapshot: string | null
    scoreBefore: number | "Infinity" | "-Infinity" | "NaN" | null
    scoreAfter: number | "Infinity" | "-Infinity" | "NaN" | null
    status: "trial" | "kept" | "rolled_back" | "quarantined"
    timeCreated: number | "Infinity" | "-Infinity" | "NaN"
  }

  export type VersionsPreview = {
    id: string
    ok: boolean
    commit?: string | null
    files?: number | null
    config: string[]
    problems: string[]
  }

  export type VersionsRollback = {
    id: string
    ok: boolean
    commit?: string | null
    restored?: number | null
    recorded?: string | null
    problems: string[]
  }

  export type VersionsStatus = {
    running?: string | null
    knownGood?: string | null
    safeBoot?: {
      at: number | "Infinity" | "-Infinity" | "NaN"
      version: string
      exit: number
      crash: string
    } | null
  }

  export type VoiceModel = {
    model: string
    name: string
    engine: string
    provider: string
    transports: VoiceTransportType[]
    available: boolean
  }

  export type VoiceTransport = VoiceWebRTCTransport | VoiceWebSocketTransport

  export type VoiceTransportInput = VoiceWebRTCTransportInput | VoiceWebSocketTransportInput

  export type VoiceTransportType = "webrtc" | "websocket"

  export type VoiceWebRTCTransport = {
    type: "webrtc"
    sdp: string
  }

  export type VoiceWebRTCTransportInput = {
    type: "webrtc"
    sdp: string
    dcid?: number | "Infinity" | "-Infinity" | "NaN" | null
  }

  export type VoiceWebSocketTransport = {
    type: "websocket"
    url: string
    token: string
    expiresAt: number
  }

  export type VoiceWebSocketTransportInput = {
    type: "websocket"
  }

  export type WebSearchID = string

  export type WebSearchProvider = {
    id: WebSearchID
    name: string
  }

  export type WebSearchResponseEncoded = {
    providerID: WebSearchID
    results: WebSearchResult[]
  }

  export type WebSearchResult = {
    url: string
    title?: string
    content?: string
    time: {
      published?: number
    }
  }

  export type WebsearchUpdated = _Event1<"websearch.updated", unknown>

  export type WorkspaceID = string

  export type WorktreeDirectory = {
    directory: AbsolutePath
    strategy?: string
  }

  export type WorktreeInfo = {
    directory: AbsolutePath
  }

  export type WorktreeList = WorktreeDirectory[]

  export type WorktreeResolved = _Event2<"worktree.resolved", {
    projectID: ProjectID
    directory: AbsolutePath
    previous: ProjectID
    adopted?: ProjectID[]
  }>

  export type WorktreeUpdated = _Event1<"worktree.updated", {
    projectID: ProjectID
  }>

  // The plugin's objects -------------------------------------------------------------------------------------------

  /** The version a host serves the plugin: its major, its minor of that major, and its optional features. */
  export interface Abi {
    major: number
    minor: number
    features: string[]
  }

  /** What a render or a view reads; every read of one call sees one store snapshot. */
  export interface Read {
    themeMode(): "dark" | "light"
    color(token: string): Rgba | undefined
    storageGet(key: string): unknown
    session(id: string): Session | undefined
    sessions(): Session[]
    family(id: string): Family
    /**
     * The loaded messages of session `id`, oldest first. They hold no provider replay state: no `native` (a
     * completed compaction's is `{ messages: true }` when the provider kept a window), `snapshot`, `rawFinish` or
     * running tool `data`. A user file the server keeps as a blob (`experimental.media_blob`) holds its
     * `media:<hash>` ref in `data`; `experimental.media.get` reads its bytes.
     */
    messages(id: string): SessionMessageInfo[]
    /** The inbox items of session `id` the server has not delivered yet, oldest first; empty while its inbox is not loaded. */
    pending(id: string): SessionInboxInfo[]
    /** The models of `location`, or where the TUI works; `undefined` while they are not loaded. */
    models(location?: LocationRef): ModelInfo[] | undefined
    /** The providers of `location`, or where the TUI works; `undefined` while they are not loaded. */
    providers(location?: LocationRef): ProviderInfo[] | undefined
    /** The OpenCode Console workspace's usage limits; `undefined` while they are not loaded. */
    limits(): UsageLimitsInfo | undefined
    model(): ModelRef | undefined
    info(): Info
    route(): Route
    interactive(): boolean
    shortcut(name: string): string | undefined
    dialogOpen(key: string): boolean
    /** The pending key sequence, one entry a stroke; empty when none is pending. */
    keymapPending(): KeymapPending[]
    composer(): Composer | undefined
    tabs(): Tab[]
    /** Whether session tabs are on in this TUI. */
    tabsEnabled(): boolean
    theme(): string | undefined
    themes(): string[]
    selection(): string | undefined
    rect(id: string): NodeRect | undefined
    focused(): Focused
    mode(): string | undefined
    mount(): MountId | undefined
    setting(name: string): unknown
    plugins(): PluginEntry[]
    /** The host's version and its optional features. */
    abi(): Abi
    /** Whether the host has optional feature `name` (`FOCUS_INPUT`, `FENCE_NODE`, `IMAGE_BOUNDS`). */
    hasFeature(name: string): boolean
    /** The seconds local time is east of UTC at `at`, in milliseconds since the epoch: it depends on the date. */
    utcOffset(at: number): number
    /** The cells `text` takes in a row and its graphemes, as the host draws it: pad and cut columns by it. */
    measure(text: string): Measure
  }

  /**
   * What a handler acts with: the reads, and effects, which wait until the outermost call returns. A render or a view
   * that calls an effect fails. The waiting calls (`fetch`, `foreground`, `select`, `prompt`, `confirm`,
   * `alert`) return a Promise that settles when the host delivers the answer.
   */
  export interface Host extends Read {
    storageSet(key: string, value: unknown): void
    storageMerge(key: string, fields: Record<string, unknown>): void
    dispatch(name: string, input?: string): void
    /**
     * Enables or disables the plugin's own command `name`, once the call returns: a disabled command binds no key
     * and is in neither the palette nor the slash list.
     */
    setEnabled(name: string, enabled: boolean): void
    toast(toast: Toast): void
    attention(attention: Attention): void
    openRoute(name: string): void
    navigate(route: Route): void
    dialog(dialog: Dialog): void
    copy(text: string, thenAction?: Action): void
    editComposer(edit: ComposerEdit): void
    setTitle(title: string): void
    setVariant(variant?: string | null): boolean
    setModel(provider: string, model: string): void
    editTab(edit: TabEdit): boolean
    clearSelection(): void
    setTheme(name: string): boolean
    setSetting(name: string, value: unknown): void
    scroll(target: Target, verb: Scroll): void
    openPanel(open: OpenPanel): void
    closePanel(surface: string): void
    overlay(overlay: Overlay): void
    closeOverlay(surface: string): void
    focus(id: string): void
    blur(): void
    setMode(mode?: string | null): void
    releaseKeys(): void
    /**
     * Waits for the reply: resolves to its body (`undefined` without one), or rejects with a `HostError` or
     * `AbortError`.
     */
    fetch(fetch: Fetch): Promise<unknown>
    /**
     * Waits until the program exits: resolves to its exit code (`undefined` when a signal ended it, which
     * `signal` names), or rejects with why it did not start.
     */
    foreground(program: Foreground): Promise<{ code?: number; signal?: string }>
    /** Shows a select and waits: resolves to the value of the option picked, or `undefined` when closed without one. */
    select(select: SelectSpec): Promise<string | undefined>
    /** Shows a one-line prompt and waits: resolves to the text entered, or `undefined` when closed without one. */
    prompt(prompt: PromptSpec): Promise<string | undefined>
    /** Shows a confirm and waits: resolves to `true` or `false`, or `undefined` when closed without an answer. */
    confirm(confirm: ConfirmSpec): Promise<boolean | undefined>
    /** Shows an alert and waits until it closed. */
    alert(alert: AlertSpec): Promise<void>
  }

  /** A select as `host.select` shows it: the contract's `Select` without its `action`. */
  export type SelectSpec = Omit<Select, "action">

  /** A prompt as `host.prompt` shows it. */
  export type PromptSpec = {
    title: string
    placeholder?: string | null
    value?: string | null
    description?: string | null
  }

  /** A confirm as `host.confirm` shows it: the contract's `Confirm` without its `action`. */
  export type ConfirmSpec = Omit<Confirm, "action">

  /** An alert as `host.alert` shows it: the contract's `Alert` without its `action`. */
  export type AlertSpec = Omit<Alert, "action">

  /** A surface's view: what it reads, its input, and a memo that keeps a subtree while its value stays. */
  export interface View {
    readonly read: Read
    readonly input: SurfaceInput
    memo(key: string, value: unknown, build: (view: View) => Node): Node
  }

  /** Where a slot claim goes; `kind` is `"append"` when left out. */
  export type At = {
    kind?: SlotKind
    path: string
  }

  /** A command; only `name` is needed, the rest are the contract's defaults. */
  export type CommandSpec = {
    name: string
    title?: string
    palette?: boolean
    group?: string | null
    slash?: string | null
    keybind?: string | null
    description?: string | null
    arguments?: boolean
    scope?: Scope
    aliases?: string[]
    enabled?: boolean
  }

  /** A surface as `setup.surface` takes it. */
  export type SurfaceSpec = {
    name: string
    place: SurfacePlace
    palette?: boolean
    layers?: Layer[]
    mounts?: boolean
  }

  /**
   * What setup registers on; each method holds only while setup runs. A handler given a `host` (a command's, an
   * event's, a mount's, a layer's or a surface's) may be `async` and wait on the host; a key handler that waits
   * has taken its key. A command that returns `"pass"` declines the key that ran it, which goes on to whatever
   * else takes it. Renders, views, code blocks and `onDispose` are synchronous and cannot wait.
   */
  export interface Setup {
    readonly id: string
    /** The `options` of the plugin's `plugins` entry, decoded. */
    readonly options: unknown
    readonly host: Host
    storageKey(key: string): void
    command(command: CommandSpec, run: (host: Host, input?: string) => "pass" | void | Promise<"pass" | void>): void
    slot(at: At, render: (read: Read, input: SlotInput, changed: Changed) => Render | null | undefined | void): void
    /**
     * Calls `run` as the host mounts the claim registered last at `at` (`true`, before it first renders)
     * and as it unmounts it (`false`).
     */
    onMount(at: At, run: (host: Host, input: SlotInput, mounted: boolean) => void | Promise<void>): void
    route(name: string, render: (read: Read, changed: Changed) => Render | null | undefined | void): void
    onRouteMount(name: string, run: (host: Host, mounted: boolean) => void | Promise<void>): void
    codeBlock(language: string, render: (read: Read, fence: Fence) => Fenced | null | undefined | void): void
    /** `event` is one of the API's events, a union tagged by `type`: `if (event.type === "…")` narrows it. */
    onEvent(types: string[], run: (host: Host, event: V2Event) => void | Promise<void>): void
    onDispose(run: (host: Host) => void): void
    layer(layer: Layer, handler: (host: Host, event: InputEvent) => Handled | void | Promise<Handled | void>): void
    surface(
      surface: SurfaceSpec,
      view: (view: View) => Node,
      handler?: (host: Host, event: InputEvent) => Handled | void | Promise<Handled | void>,
    ): void
  }

  /** The style `span` adds to a span's text. */
  export type SpanStyle = Partial<Omit<Span, "text">>

  /** The fields `text` adds to a text node. */
  export type TextProps = {
    id?: string | null
    fg?: Color | null
    wrap?: Wrap
    truncate?: boolean
    selectable?: boolean
    hover_fg?: Color | null
    layout?: Layout
    on_click?: Click | null
    hover_events?: boolean
  }

  /** The fields `column` and `row` add to a box. */
  export type BoxProps = {
    id?: string | null
    gap?: number
    padding?: [number, number]
    justify?: Justify
    align?: Align
    bg?: Color | null
    layout?: Layout
    on_click?: Click | null
    border?: Border | null
    padding_sides?: Edges | null
    wrap?: boolean
    overflow?: Overflow
    sticky?: Edge | null
    anchor?: Anchor | null
    split?: Split | null
    visible?: boolean
    focusable?: boolean
    pointer?: boolean
    hover?: Color | null
    hover_events?: boolean
  }

  /** The definition returned by `define`, exported as default from a plugin's entry module. */
  export interface PluginDefinition {
    readonly setup: (setup: Setup) => void
  }

  /**
   * The API's operations, by the generated client's names: `await client.session.inbox.list({ sessionID: id })`
   * waits, as `host.fetch` does, and resolves to the operation's output (the reply's `data` where it answers in
   * `data`) or rejects with a `HostError` or `AbortError`.
   */
  export type Client = {
    agent: {
      get: (input: {
        agentID: string
        location?: { directory?: string }
      }) => Promise<{
        location: LocationPublicRef
        data: AgentInfo
      }>
      list: (input?: {
        location?: { directory?: string }
      }) => Promise<{
        location: LocationPublicRef
        data: AgentInfo[]
      }>
    }
    command: {
      list: (input?: {
        location?: { directory?: string }
      }) => Promise<{
        location: LocationPublicRef
        data: CommandInfo[]
      }>
    }
    config: {
      get: (input?: {
        location?: { directory?: string }
      }) => Promise<ConfigEntry[]>
      shells: (input?: {}) => Promise<ConfigShellOption[]>
    }
    credential: {
      activate: (input: {
        credentialID: string
      }) => Promise<void>
      create: (input: {
        id?: CredentialID
        integrationID: IntegrationID
        label?: string
        value: CredentialValue
        activate?: boolean
      }) => Promise<CredentialEntry>
      list: (input?: {}) => Promise<CredentialEntry[]>
      remove: (input: {
        credentialID: string
      }) => Promise<void>
      update: (input: {
        credentialID: string
        label: string
      }) => Promise<void>
    }
    debug: {
      heapDump: (input?: {
        directory?: string
      }) => Promise<{
        path: string
        pid: number
        memory: {
          rss: number | "Infinity" | "-Infinity" | "NaN"
          heapTotal: number | "Infinity" | "-Infinity" | "NaN"
          heapUsed: number | "Infinity" | "-Infinity" | "NaN"
          external: number | "Infinity" | "-Infinity" | "NaN"
          arrayBuffers: number | "Infinity" | "-Infinity" | "NaN"
        }
      }>
      location: {
        evict: (input?: {
          location?: { directory?: string }
        }) => Promise<void>
        list: (input?: {}) => Promise<LocationPublicRef[]>
      }
    }
    event: {
      subscribe: (input?: {
        types?: Array<("location.shutdown" | "models-dev.refreshed" | "credential.updated" | "credential.switched" | "integration.updated" | "provider.updated" | "model.updated" | "agent.updated" | "session.created" | "session.agent.selected" | "session.model.selected" | "session.moved" | "session.renamed" | "session.metadata.updated" | "session.permissions" | "session.continued" | "session.viewed" | "session.archived" | "session.unarchived" | "session.usage.updated" | "session.deleted" | "session.forked" | "session.inbox.delivered" | "session.inbox.enqueued" | "session.inbox.cancelled" | "session.inbox.delivery.changed" | "session.execution.started" | "session.execution.succeeded" | "session.execution.failed" | "session.execution.interrupted" | "session.instructions.updated" | "session.synthetic" | "session.skill.activated" | "session.shell.started" | "session.shell.ended" | "session.step.started" | "session.step.first-token" | "session.step.streamed" | "session.step.ended" | "session.step.failed" | "session.text.started" | "session.text.delta" | "session.text.ended" | "session.reasoning.started" | "session.reasoning.delta" | "session.reasoning.ended" | "session.tool.input.started" | "session.tool.input.delta" | "session.tool.input.ended" | "session.tool.called" | "session.tool.durable" | "session.tool.progress" | "session.tool.success" | "session.tool.failed" | "session.retry.scheduled" | "session.compaction.started" | "session.compaction.delta" | "session.compaction.ended" | "session.compaction.failed" | "session.revert.staged" | "session.revert.cleared" | "session.revert.committed" | "session.capability.blocked" | "session.capability.resolved" | "session.clause.updated" | "filesystem.changed" | "reference.updated" | "permission.asked" | "permission.replied" | "plugin.updated" | "project.updated" | "worktree.updated" | "worktree.resolved" | "command.updated" | "config.updated" | "skill.updated" | "pty.created" | "pty.updated" | "pty.exited" | "pty.deleted" | "persistent-pty.added" | "persistent-pty.removed" | "persistent-pty.updated" | "shell.created" | "shell.exited" | "shell.deleted" | "experimental.job.updated" | "form.created" | "form.replied" | "form.cancelled" | "websearch.updated" | "experimental.push.updated" | "artifact.updated" | "session.asset.added" | "session.asset.updated" | "session.asset.removed" | "session.status" | "session.idle" | "tui.prompt.append" | "tui.command.execute" | "tui.toast.show" | "tui.session.select" | "installation.updated" | "installation.update-available" | "vcs.branch.updated" | "mcp.status.changed" | "mcp.resources.changed" | "experimental.mcp.event" | "orchestration.run.started" | "orchestration.node.started" | "orchestration.node.promoted" | "orchestration.node.recovered" | "orchestration.node.tainted" | "orchestration.node.ended" | "orchestration.verifier.started" | "orchestration.verifier.ended" | "orchestration.run.ended" | "orchestration.lesson.recorded" | "orchestration.lessons.pruned" | "orchestration.node.signed" | "orchestration.work_order.issued" | "blackboard.written" | "blackboard.promoted" | "blackboard.superseded" | "blackboard.contradiction" | "artifact.registered" | "artifact.invalidated" | "artifact.verified" | "artifact.regeneration_requested" | "artifact.removed" | "executive.decided" | "executive.contract.revised" | "context.assembled" | "context.compacted" | "context.transferred" | "context.conflict" | "harness.skill.loaded" | "harness.action.decided" | "harness.change.recorded" | "harness.verdict.recorded" | "harness.automation.ran" | "harness.laptop.control" | "harness.budget.threshold" | "harness.version.recorded" | "harness.skill.admitted" | "harness.updated" | "learning.job.changed" | "learning.procedure.changed" | "runtime.operation.changed" | "runtime.view.changed" | "evolution.mission.changed" | "evolution.step.changed" | "evolution.release.changed" | "control.stop.finished" | "control.halt.changed" | "control.backup.changed" | "control.connectivity.changed") | string>
      }) => Promise<void>
    }
    experimental: {
      admission: {
        admit: (input: {
          kind: AdmissionKind
          name: string
        }) => Promise<{
          before: string
          after: string
          admitted: boolean
        }>
        get: (input?: {}) => Promise<Admission>
        project: {
          get: (input: {
            directory: string
          }) => Promise<AdmissionProjectPlugins>
          update: (input?: {
            ask?: boolean
            approve?: string
          }) => Promise<{
            ask: boolean
            approved: boolean
          }>
        }
      }
      artifacts: {
        create: (input: {
          location?: { directory?: string }
          title: string
          files: Record<string, string>
          entry?: string
          provider?: string
          visibility?: ArtifactVisibility
          sessionID?: SessionID
        }) => Promise<{
          location: LocationPublicRef
          data: ArtifactInfo
        }>
        delete: (input: {
          artifactID: string
          location?: { directory?: string }
        }) => Promise<void>
        get: (input: {
          artifactID: string
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: ArtifactContent
        }>
        list: (input?: {
          location?: { directory?: string }
          sessionID?: string
          provider?: string
        }) => Promise<{
          location: LocationPublicRef
          data: ArtifactInfo[]
        }>
        providers: (input?: {
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: ArtifactProvider[]
        }>
        update: (input: {
          artifactID: string
          location?: { directory?: string }
          title?: string
          files: Record<string, string>
          entry?: string
          sessionID?: SessionID
        }) => Promise<{
          location: LocationPublicRef
          data: ArtifactInfo
        }>
        view: (input: {
          artifactID: string
          location?: { directory?: string }
          path: string
        }) => Promise<string>
      }
      auth: {
        token: (input: {
          scope: ServerTokenScope
          ttl_seconds?: number | null
        }) => Promise<ServerToken>
      }
      automation: {
        create: (input: {
          sessionID?: SessionID
          directory?: string
          name: string
          trigger: AutomationTrigger
          action: AutomationActionInput
          expires?: string
          timeout?: string
          state?: unknown
        }) => Promise<AutomationInfo>
        delete: (input: {
          automationID: string
        }) => Promise<void>
        get: (input: {
          automationID: string
        }) => Promise<AutomationInfo>
        list: (input?: {
          sessionID?: string
          directory?: string
        }) => Promise<AutomationInfo[]>
        pause: (input: {
          automationID: string
        }) => Promise<AutomationInfo>
        resume: (input: {
          automationID: string
        }) => Promise<AutomationInfo>
        run: (input: {
          automationID: string
        }) => Promise<AutomationInfo>
        trigger: (input: {
          automationID: string
        }) => Promise<AutomationInfo>
        update: (input: {
          automationID: string
          name?: string
          trigger?: AutomationTrigger
          action?: AutomationActionInput
          expires?: string | false
          timeout?: string | false
          state?: unknown
        }) => Promise<AutomationInfo>
      }
      blob: {
        content: (input: {
          blobID: string
        }) => Promise<string>
        create: (input: {
          name?: string
          sessionID?: string
          payload: string
        }) => Promise<BlobInfo>
        get: (input: {
          blobID: string
        }) => Promise<BlobInfo>
        list: (input?: {
          sessionID?: string
          mime?: string
          limit?: number
          cursor?: string
        }) => Promise<BlobListResponse>
        remove: (input: {
          blobID: string
        }) => Promise<void>
        update: (input: {
          blobID: string
          name?: string | null
          metadata?: BlobMetadata | null
        }) => Promise<BlobInfo>
      }
      block: {
        answer: (input: {
          blockID: string
          outcome: "granted" | "denied" | "cancelled"
        }) => Promise<{
          block: Block
          settled: boolean
        }>
        list: (input?: {
          sessionID?: string
          open?: "true" | "false"
        }) => Promise<Block[]>
      }
      browser: {
        tunnel: (input?: {}) => Promise<boolean>
      }
      chain: {
        export: (input: {
          sessionID: string
          sanitize?: "true" | "false"
        }) => Promise<SessionTransferData[]>
        interrupt: (input: {
          sessionID: string
        }) => Promise<{
          members: number
          interrupted: number
        }>
        members: (input: {
          sessionID: string
        }) => Promise<ChainMember[]>
      }
      config: {
        update: (input?: {
          shell?: string | null
          model?: ConfigModelShort | null
          default_agent?: string | null
          update?: "disable" | "notify" | "auto" | null
          share?: "manual" | "auto" | "disabled" | null
          username?: string | null
          timezone?: string | null
          snapshots?: boolean | null
          agents?: Record<string, {
            model?: ConfigModelShort | null
          }>
          providers?: Record<string, {
            canonical?: ProviderID
            name?: string
            env?: string[]
            package?: string
            compatibility?: ProviderCompatibility
            settings?: ConfigProviderSettings
            headers?: Record<string, string>
            body?: Record<string, unknown>
            identity?: string
            discovery?: {
              format: ConfigProviderDiscoveryFormat
              path?: string
            }
            models?: Record<string, {
              modelID?: string
              type?: ModelType
              family?: string
              name?: string
              releaseDate?: string
              compatibility?: ModelCompatibility
              package?: string
              realtime?: ModelRealtime
              settings?: ConfigModelSettings
              headers?: Record<string, string>
              body?: Record<string, unknown>
              capabilities?: ConfigModelCapabilities
              variants?: Array<{
                id: string
                settings?: ConfigModelVariantSettings
                headers?: Record<string, string>
                body?: Record<string, unknown>
              }>
              cost?: {
                tier?: {
                  type: "context"
                  size: number
                }
                input: MoneyUSDPerMillionTokens
                output: MoneyUSDPerMillionTokens
                cache?: {
                  read?: MoneyUSDPerMillionTokens
                  write?: MoneyUSDPerMillionTokens
                }
              } | Array<{
                tier?: {
                  type: "context"
                  size: number
                }
                input: MoneyUSDPerMillionTokens
                output: MoneyUSDPerMillionTokens
                cache?: {
                  read?: MoneyUSDPerMillionTokens
                  write?: MoneyUSDPerMillionTokens
                }
              }>
              disabled?: boolean
              limit?: {
                context?: number
                input?: number
                output?: number
              }
            }>
          } | null>
          show_providers?: string[]
          mcp?: {
            servers: Record<string, McpLocalConfigEncoded | McpRemoteConfigEncoded | null>
          }
          experimental?: {
            mcp_apps?: boolean | null
            mcp_pin?: boolean | null
            skill_pin?: boolean | null
            admission?: boolean | null
            mission_state?: boolean | null
            model_profiles?: Record<string, ConfigExperimentalModelProfile> | null
            model_profile?: string | null
            auto_model?: boolean | null
            task_models?: {
              plan?: ConfigModelShort | null
              code?: ConfigModelShort | null
              debug?: ConfigModelShort | null
              test?: ConfigModelShort | null
              review?: ConfigModelShort | null
              verify?: ConfigModelShort | null
              research?: ConfigModelShort | null
              write?: ConfigModelShort | null
              chat?: ConfigModelShort | null
            } | null
          }
        }) => Promise<void>
      }
      context: {
        correct: (input: {
          location?: { directory?: string }
          sessionID: SessionID
          handle: string
          text: string
          reason?: string
        }) => Promise<{
          location: LocationPublicRef
          data: ContextFilesCorrectResult
        }>
        export: (input: {
          location?: { directory?: string }
          sessionID: string
          scope?: "session" | "agent"
        }) => Promise<{
          location: LocationPublicRef
          data: Record<string, string>
        }>
        inspector: (input: {
          location?: { directory?: string }
          sessionID: string
          scope?: "session" | "agent"
        }) => Promise<{
          location: LocationPublicRef
          data: ContextFilesInspector
        }>
        pin: (input: {
          location?: { directory?: string }
          sessionID: SessionID
          handle: string
          pinned: boolean
          note?: string
        }) => Promise<{
          location: LocationPublicRef
          data: ContextFilesPin[]
        }>
        read: (input: {
          location?: { directory?: string }
          sessionID: string
          scope?: "session" | "agent"
          file: "mission.md" | "requirements.md" | "plan.json" | "progress.md" | "decisions.md" | "assumptions.md" | "research.md" | "patterns.md" | "findings.md" | "failures.md" | "handoff.md" | "verification.json" | "artifacts.json" | "checkpoint.json"
          section?: string
          version?: string
          cursor?: string
        }) => Promise<{
          location: LocationPublicRef
          data: ContextFilesReadResult
        }>
        revise: (input: {
          location?: { directory?: string }
          sessionID: SessionID
          expectedRevision: number | "Infinity" | "-Infinity" | "NaN"
          amendment: string
          objective?: string
          add?: string[]
          change?: Array<{
            id: string
            text: string
          }>
          remove?: string[]
          assumptions?: string[]
        }) => Promise<{
          location: LocationPublicRef
          data: ContextFilesReviseResult
        }>
      }
      control: {
        audit: (input?: {
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: ControlAuditEntry[]
        }>
        backup: (input?: {
          location?: { directory?: string }
          kind?: ControlBackupKind
        }) => Promise<{
          location: LocationPublicRef
          data: ControlBackupInfo
        }>
        backups: (input?: {
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: ControlBackupInfo[]
        }>
        checkConnectivity: (input?: {
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: ControlConnectivity
        }>
        connectivity: (input?: {
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: ControlConnectivity
        }>
        decideDeferred: (input: {
          location?: { directory?: string }
          id: string
          decision: "confirm" | "drop"
        }) => Promise<{
          location: LocationPublicRef
          data: ControlDeferredWork
        }>
        diagnostics: (input?: {
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: ControlDiagnostics
        }>
        exportData: (input?: {
          location?: { directory?: string }
          projects?: string[]
          parts?: ControlExportPart[]
        }) => Promise<{
          location: LocationPublicRef
          data: ControlExportInfo
        }>
        forget: (input: {
          location?: { directory?: string }
          projectID: string
          confirmation: string
        }) => Promise<{
          location: LocationPublicRef
          data: ControlForgetPreview
        }>
        forgetPreview: (input: {
          projectID: string
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: ControlForgetPreview
        }>
        halt: (input?: {
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: ControlHaltState
        }>
        health: (input?: {
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: ControlHealth
        }>
        importApply: (input: {
          location?: { directory?: string }
          staging: string
          onConflict: "skip" | "replace"
        }) => Promise<{
          location: LocationPublicRef
          data: ControlImportResult
        }>
        importStage: (input: {
          location?: { directory?: string }
          path: string
        }) => Promise<{
          location: LocationPublicRef
          data: ControlImportPreview
        }>
        rehearseBackup: (input: {
          location?: { directory?: string }
          id: string
        }) => Promise<{
          location: LocationPublicRef
          data: ControlBackupInfo
        }>
        repair: (input: {
          location?: { directory?: string }
          area: "orphans" | "interrupted"
        }) => Promise<{
          location: LocationPublicRef
          data: ControlHealthItem
        }>
        restore: (input: {
          location?: { directory?: string }
          id: string
          confirmation: string
        }) => Promise<{
          location: LocationPublicRef
          data: ControlRestorePlan
        }>
        restorePreview: (input: {
          id: string
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: ControlRestorePlan
        }>
        resume: (input?: {
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: ControlHaltState
        }>
        setOffline: (input: {
          location?: { directory?: string }
          offline: boolean
        }) => Promise<{
          location: LocationPublicRef
          data: ControlConnectivity
        }>
        stop: (input: {
          location?: { directory?: string }
          scope: ControlStopScope
          sessionID?: string
          reason?: string
        }) => Promise<{
          location: LocationPublicRef
          data: ControlStopReport
        }>
        stops: (input?: {
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: ControlStopReport[]
        }>
        system: (input?: {
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: ControlSystem
        }>
        tombstones: (input?: {
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: ControlTombstone[]
        }>
        verifyAudit: (input?: {
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: ControlAuditCheck
        }>
        verifyBackup: (input: {
          location?: { directory?: string }
          id: string
        }) => Promise<{
          location: LocationPublicRef
          data: ControlBackupInfo
        }>
      }
      evolution: {
        abandonRelease: (input: {
          location?: { directory?: string }
          id: string
        }) => Promise<{
          location: LocationPublicRef
          data: EvolutionRelease
        }>
        approve: (input: {
          location?: { directory?: string }
          id: string
          confirmation: string
          candidateCommit: string
          expectedBase: string
        }) => Promise<{
          location: LocationPublicRef
          data: EvolutionRelease
        }>
        authorize: (input: {
          location?: { directory?: string }
          id: string
          confirmation: string
          revision: number
        }) => Promise<{
          location: LocationPublicRef
          data: EvolutionMission
        }>
        build: (input: {
          location?: { directory?: string }
          id: string
        }) => Promise<{
          location: LocationPublicRef
          data: EvolutionCommandEvidence[]
        }>
        cancel: (input: {
          location?: { directory?: string }
          id: string
          quarantine?: boolean
          reason?: string
        }) => Promise<{
          location: LocationPublicRef
          data: EvolutionMission
        }>
        changes: (input: {
          id: string
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: EvolutionChanges
        }>
        checkpoint: (input: {
          location?: { directory?: string }
          id: string
          label?: string
        }) => Promise<{
          location: LocationPublicRef
          data: EvolutionCheckpoint
        }>
        checkpoints: (input: {
          id: string
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: EvolutionCheckpoint[]
        }>
        compare: (input: {
          first: string
          second: string
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: EvolutionCandidateComparison
        }>
        diagnostics: (input: {
          id: string
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: EvolutionDiagnostic[]
        }>
        history: (input?: {
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: EvolutionHistoryEntry[]
        }>
        launch: (input: {
          location?: { directory?: string }
          id: string
          sessionID: string
          credentials?: string[]
          cols?: number
          rows?: number
        }) => Promise<{
          location: LocationPublicRef
          data: EvolutionMission
        }>
        missions: (input?: {
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: EvolutionMission[]
        }>
        open: (input: {
          location?: { directory?: string }
          request: string
          constraints?: string[]
        }) => Promise<{
          location: LocationPublicRef
          data: EvolutionMission
        }>
        pause: (input: {
          location?: { directory?: string }
          id: string
        }) => Promise<{
          location: LocationPublicRef
          data: EvolutionMission
        }>
        reauthorize: (input: {
          location?: { directory?: string }
          id: string
          confirmation: string
        }) => Promise<{
          location: LocationPublicRef
          data: EvolutionMission
        }>
        releasePreview: (input: {
          id: string
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: EvolutionReleasePreview
        }>
        releases: (input: {
          id: string
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: EvolutionRelease[]
        }>
        repair: (input: {
          location?: { directory?: string }
          id: string
        }) => Promise<{
          location: LocationPublicRef
          data: EvolutionMission
        }>
        restore: (input: {
          location?: { directory?: string }
          id: string
          checkpoint: string
          confirmation: string
        }) => Promise<{
          location: LocationPublicRef
          data: EvolutionMission
        }>
        resumeRelease: (input: {
          location?: { directory?: string }
          id: string
        }) => Promise<{
          location: LocationPublicRef
          data: EvolutionRelease
        }>
        rollback: (input: {
          location?: { directory?: string }
          releaseID: string
          confirmation: string
          restoreConfig?: boolean
        }) => Promise<{
          location: LocationPublicRef
          data: EvolutionRelease
        }>
        rollbackPreview: (input: {
          id: string
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: EvolutionRollbackPreview
        }>
        run: (input: {
          location?: { directory?: string }
          id: string
          args: string[]
          credentials?: string[]
        }) => Promise<{
          location: LocationPublicRef
          data: EvolutionCommandEvidence
        }>
        runtimeStatus: (input: {
          id: string
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: EvolutionRuntimeStatus
        }>
        start: (input: {
          location?: { directory?: string }
          id: string
        }) => Promise<{
          location: LocationPublicRef
          data: EvolutionMission
        }>
        steer: (input: {
          location?: { directory?: string }
          id: string
          requirements?: string[]
          constraints?: string[]
          acceptanceCriteria?: string[]
          note?: string
        }) => Promise<{
          location: LocationPublicRef
          data: EvolutionMission
        }>
        steps: (input: {
          id: string
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: EvolutionStep[]
        }>
        stopRuntime: (input: {
          location?: { directory?: string }
          id: string
        }) => Promise<{
          location: LocationPublicRef
          data: EvolutionMission
        }>
        sync: (input: {
          location?: { directory?: string }
          id: string
          strategy: EvolutionSyncStrategy
          proposed: string
          confirmation?: string
        }) => Promise<{
          location: LocationPublicRef
          data: EvolutionSyncResult
        }>
        syncPreview: (input: {
          id: string
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: EvolutionSyncPreview
        }>
        verification: (input: {
          id: string
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: EvolutionVerificationReport | null
        }>
        verify: (input: {
          location?: { directory?: string }
          id: string
        }) => Promise<{
          location: LocationPublicRef
          data: EvolutionMission
        }>
      }
      file: {
        unwatch: (input: {
          location?: { directory?: string }
          path: string
        }) => Promise<void>
        watch: (input: {
          location?: { directory?: string }
          path: string
        }) => Promise<void>
        write: (input: {
          location?: { directory?: string }
          path: string
          payload: string
        }) => Promise<{
          location: LocationPublicRef
          data: FileSystemWrite
        }>
      }
      find: {
        ask: (input: {
          candidate: FindCandidate
          question: string
        }) => Promise<{
          answer: string
        }>
        install: (input: {
          id: string
          secrets?: Record<string, string> | null
        }) => Promise<FindPlaced>
        installed: (input?: {}) => Promise<FindInstalled[]>
        prepare: (input: {
          candidate: FindCandidate
        }) => Promise<FindCard>
        rollback: (input: {
          name: string
        }) => Promise<{
          archive: string
          restored: boolean
        }>
        search: (input: {
          query: string
        }) => Promise<FindResult>
        try: (input: {
          id: string
        }) => Promise<FindTryOutcome>
        uninstall: (input: {
          kind: "skill" | "mcp" | "plugin"
          name: string
        }) => Promise<{
          archive: string
        }>
        updates: (input?: {}) => Promise<FindUpdateReport[]>
      }
      flag: {
        get: (input?: {
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: Record<string, boolean>
        }>
        state: (input?: {
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: Record<string, {
            enabled: boolean
            source: "env" | "config" | "default" | "breaker" | "requires"
            requires: string[]
            breaker?: {
              state: string
              reason?: string | null
            } | null
          }>
        }>
      }
      generate: {
        decisions: (input: {
          model: ModelRef
          input: GenerateDecisionPart[]
          questions: GenerateDecisionQuestion[]
        }) => Promise<GenerateDecisionResult>
        image: (input: {
          model: ModelRef
          prompt: string
          images?: GenerateFile[]
          n?: number
          aspect?: GenerateImageAspect
          resolution?: GenerateImageResolution
        }) => Promise<GenerateImageResult>
        speech: (input: {
          model: ModelRef
          text: string
          voice?: string
          format?: string
          speed?: number
          language?: string
          instructions?: string
        }) => Promise<string>
        text: (input: {
          prompt: string
          model?: ModelRef | null
        }) => Promise<{
          text: string
        }>
        transcription: (input: {
          model: ModelRef
          audio: GenerateFile
          images?: GenerateImageFile[]
          language?: string
          prompt?: string
          timestamps?: "segment" | "word"
        }) => Promise<GenerateTranscriptionResult>
        video: {
          create: (input: {
            model: ModelRef
            prompt: string
            start?: GenerateImageFile
            end?: GenerateImageFile
            references?: GenerateFile[]
            duration?: number
            aspect?: GenerateVideoAspect
            resolution?: GenerateVideoResolution
            sound?: boolean
          }) => Promise<GenerateVideoRunning>
          get: (input: {
            id: string
          }) => Promise<GenerateVideoJob>
        }
      }
      harness: {
        asks: (input?: {
          location?: { directory?: string }
          sessionID?: string
        }) => Promise<{
          location: LocationPublicRef
          data: HarnessSnapshotAsk[]
        }>
        snapshot: (input: {
          location?: { directory?: string }
          sessionID: string
        }) => Promise<{
          location: LocationPublicRef
          data: HarnessSnapshotInfo
        }>
      }
      integration: {
        wellknown: {
          add: (input: {
            location?: { directory?: string }
            url: string
          }) => Promise<void>
        }
      }
      intelligence: {
        apps: {
          connect: (input: {
            location?: { directory?: string }
            app: string
            provider?: string
            workspace?: boolean
          }) => Promise<{
            location: LocationPublicRef
            data: IntelligenceAppResult
          }>
          disconnect: (input: {
            location?: { directory?: string }
            account: string
          }) => Promise<{
            location: LocationPublicRef
            data: IntelligenceAppResult
          }>
          list: (input?: {
            location?: { directory?: string }
            refresh?: "true" | "false"
          }) => Promise<{
            location: LocationPublicRef
            data: IntelligenceAppEntry[]
          }>
          runtime: (input?: {
            location?: { directory?: string }
          }) => Promise<{
            location: LocationPublicRef
            data: IntelligenceAppRuntimeStatus
          }>
          test: (input: {
            location?: { directory?: string }
            account: string
          }) => Promise<{
            location: LocationPublicRef
            data: IntelligenceAppResult
          }>
        }
        github: {
          contract: (input: {
            location?: { directory?: string }
            issue: number
          }) => Promise<{
            location: LocationPublicRef
            data: {
              contract: string
            }
          }>
          login: (input?: {
            location?: { directory?: string }
            token?: string
          }) => Promise<{
            location: LocationPublicRef
            data: IntelligenceGithubLoginResult
          }>
          loginPoll: (input: {
            location?: { directory?: string }
            deviceCode: string
          }) => Promise<{
            location: LocationPublicRef
            data: IntelligenceGithubLoginResult
          }>
          logout: (input?: {
            location?: { directory?: string }
          }) => Promise<{
            location: LocationPublicRef
            data: IntelligenceActionResult
          }>
          overview: (input?: {
            location?: { directory?: string }
          }) => Promise<{
            location: LocationPublicRef
            data: IntelligenceGithubOverview
          }>
        }
        mode: {
          get: (input: {
            location?: { directory?: string }
            sessionID: string
          }) => Promise<{
            location: LocationPublicRef
            data: IntelligenceModeState
          }>
          set: (input: {
            location?: { directory?: string }
            sessionID: string
            mode: IntelligenceModePreference
          }) => Promise<{
            location: LocationPublicRef
            data: IntelligenceModeState
          }>
        }
        packs: {
          assess: (input?: {
            location?: { directory?: string }
          }) => Promise<{
            location: LocationPublicRef
            data: IntelligencePackAssessment[]
          }>
        }
        project: (input?: {
          location?: { directory?: string }
          refresh?: "true" | "false"
        }) => Promise<{
          location: LocationPublicRef
          data: IntelligenceProjectProfile | null
        }>
        setup: {
          apply: (input: {
            location?: { directory?: string }
            ids: string[]
          }) => Promise<{
            location: LocationPublicRef
            data: IntelligenceActionResult
          }>
          plan: (input?: {
            location?: { directory?: string }
          }) => Promise<{
            location: LocationPublicRef
            data: IntelligenceSetupPlan
          }>
        }
        web: {
          bind: (input: {
            location?: { directory?: string }
            url: string
            access: "read" | "interact"
            workspace?: boolean
          }) => Promise<{
            location: LocationPublicRef
            data: {
              ok: boolean
              message: string
              binding?: IntelligenceWebBinding
            }
          }>
          list: (input?: {
            location?: { directory?: string }
          }) => Promise<{
            location: LocationPublicRef
            data: IntelligenceWebBinding[]
          }>
          login: (input: {
            location?: { directory?: string }
            origin: string
          }) => Promise<{
            location: LocationPublicRef
            data: IntelligenceActionResult
          }>
          unbind: (input: {
            location?: { directory?: string }
            origin: string
          }) => Promise<{
            location: LocationPublicRef
            data: IntelligenceActionResult
          }>
        }
      }
      job: {
        cancel: (input: {
          id: string
          quiet?: boolean
        }) => Promise<void>
        list: (input?: {
          sessionID?: string
          kind?: "shell" | "subagent" | "image" | "video" | "codemode"
          status?: "running" | "completed" | "error" | "cancelled"
          descendants?: boolean
        }) => Promise<JobInfo[]>
      }
      knowledge: {
        forget: (input: {
          location?: { directory?: string }
          documentID?: string
          path?: string
          reason: string
        }) => Promise<{
          location: LocationPublicRef
          data: KnowledgeForgetResult
        }>
        read: (input?: {
          location?: { directory?: string }
          handle?: string
          path?: string
          cursor?: string
        }) => Promise<{
          location: LocationPublicRef
          data: KnowledgeReadResult
        }>
        search: (input?: {
          location?: { directory?: string }
          query?: string
          phrase?: string
          symbol?: string
          cursor?: string
        }) => Promise<{
          location: LocationPublicRef
          data: KnowledgeSearchResult
        }>
        source: (input: {
          location?: { directory?: string }
          sourceID: string
          action: KnowledgeSourceAction
        }) => Promise<{
          location: LocationPublicRef
          data: KnowledgeSource[]
        }>
        status: (input?: {
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: KnowledgeStatus
        }>
      }
      learning: {
        consolidate: (input?: {
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: LearningJob
        }>
        control: (input: {
          location?: { directory?: string }
          id: string
          action: LearningJobAction
        }) => Promise<{
          location: LocationPublicRef
          data: LearningJob
        }>
        correct: (input: {
          location?: { directory?: string }
          text: string
          kind?: LearningExperienceKind
          subject?: string
          sessionID?: string
          paths?: string[]
          everywhere?: boolean
        }) => Promise<{
          location: LocationPublicRef
          data: LearningJob
        }>
        entries: (input?: {
          location?: { directory?: string }
          kind?: "implementation_pattern" | "task_strategy" | "tool_usage" | "environment_fix" | "user_correction" | "preference" | "decision" | "recovery_strategy" | "failed_approach" | "verification_technique" | "procedure" | "dependency_compat" | "research_technique" | "agent_allocation" | "skill_performance"
          trust?: "untrusted" | "observed" | "verified" | "confirmed"
        }) => Promise<{
          location: LocationPublicRef
          data: LearningEntry[]
        }>
        pause: (input: {
          location?: { directory?: string }
          paused: boolean
        }) => Promise<{
          location: LocationPublicRef
          data: LearningStatus
        }>
        procedure: (input: {
          location?: { directory?: string }
          id: string
        }) => Promise<{
          location: LocationPublicRef
          data: LearningProcedureDetail
        }>
        procedureAction: (input: {
          location?: { directory?: string }
          id: string
          action: LearningProcedureAction
          version?: number
          changes?: LearningProcedureChanges
          reason?: string
        }) => Promise<{
          location: LocationPublicRef
          data: LearningProcedure
        }>
        procedures: (input?: {
          location?: { directory?: string }
          status?: "candidate" | "verified" | "quarantined" | "retired" | "superseded"
        }) => Promise<{
          location: LocationPublicRef
          data: LearningProcedure[]
        }>
        status: (input?: {
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: LearningStatus
        }>
        teach: (input: {
          location?: { directory?: string }
          text: string
          kind?: LearningExperienceKind
          subject?: string
          sessionID?: string
          paths?: string[]
          everywhere?: boolean
        }) => Promise<{
          location: LocationPublicRef
          data: LearningJob
        }>
      }
      machine: {
        add: (input: {
          name: string
          reach: MachineReach[]
          replace?: boolean | null
        }) => Promise<MachineInvite>
        file: {
          list: (input: {
            path: string
          }) => Promise<MachineFileEntry[]>
          read: (input: {
            path: string
            ticket?: string
          }) => Promise<string>
          ticket: (input: {
            path: string
          }) => Promise<MachineFileTicket>
        }
        list: (input?: {}) => Promise<MachineInfo[]>
        remove: (input: {
          name: string
        }) => Promise<void>
        update: (input: {
          name: string
          version?: string
          mode?: MachineUpdateMode
        }) => Promise<MachineUpdateResult>
      }
      mcp: {
        add: (input: {
          server: string
          location?: { directory?: string }
          config: McpLocalConfigEncoded | McpRemoteConfigEncoded
        }) => Promise<void>
        app: {
          call: (input: {
            server: string
            location?: { directory?: string }
            sessionID: SessionID
            name: unknown
            arguments?: Record<string, unknown> | null
          }) => Promise<{
            location: LocationPublicRef
            data: McpAppCallResult
          }>
          resource: (input: {
            server: string
            location?: { directory?: string }
            sessionID: SessionID
            uri: string
          }) => Promise<{
            location: LocationPublicRef
            data: McpResourceContent
          }>
        }
        client: {
          token: (input: {
            location?: { directory?: string }
            name: string
            "x-opencode-ticket"?: string
          }) => Promise<{
            location: LocationPublicRef
            data: PtyTicketConnectToken
          }>
        }
        connect: (input: {
          server: string
          location?: { directory?: string }
        }) => Promise<void>
        disconnect: (input: {
          server: string
          location?: { directory?: string }
        }) => Promise<void>
        remove: (input: {
          server: string
          location?: { directory?: string }
        }) => Promise<void>
      }
      media: {
        get: (input: {
          hash: string
        }) => Promise<string>
      }
      migration: {
        v1: {
          status: (input?: {}) => Promise<{
            status: "required" | "completed"
          } | {
            status: "running"
            progress: {
              label: string
              numerator?: number | null
              denominator?: number | null
            }
          } | {
            status: "error"
            error: string
          }>
        }
      }
      orchestration: {
        artifactLineage: (input: {
          artifactID: string
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: OrchestrationArtifactLineageResponse | null
        }>
        artifactPreview: (input: {
          artifactID: string
          location?: { directory?: string }
          startLine?: number
          endLine?: number
          maxBytes?: number
          query?: string
        }) => Promise<{
          location: LocationPublicRef
          data: OrchestrationArtifactPreviewResponse | null
        }>
        artifactRegenerate: (input: {
          artifactID: string
          location?: { directory?: string }
          reason?: string
        }) => Promise<{
          location: LocationPublicRef
          data: OrchestrationArtifactRegenerateResponse | null
        }>
        artifactRemove: (input: {
          artifactID: string
          location?: { directory?: string }
          deleteFile: boolean
          evenIfChanged?: boolean
        }) => Promise<{
          location: LocationPublicRef
          data: OrchestrationArtifactRemoveResponse | null
        }>
        artifactVerify: (input: {
          artifactID: string
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: OrchestrationArtifactVerifyResponse | null
        }>
        artifacts: (input?: {
          location?: { directory?: string }
          runID?: string
          sessionID?: string
          kind?: "code" | "pdf" | "xlsx" | "pptx" | "docx" | "csv" | "image" | "video" | "cad" | "report" | "data" | "other"
          status?: "generated" | "tested" | "verified" | "outdated" | "invalid" | "unavailable"
          query?: string
          validOnly?: "true" | "false"
          canonicalOnly?: "true" | "false"
          limit?: number
          offset?: number
        }) => Promise<{
          location: LocationPublicRef
          data: OrchestrationArtifactListResponse
        }>
        blackboard: (input?: {
          location?: { directory?: string }
          runID?: string
          scope?: string
          kind?: "fact" | "assumption" | "finding" | "artifact_ref" | "decision"
          status?: "unverified" | "verified" | "disputed" | "superseded"
          query?: string
          includeSuperseded?: "true" | "false"
          limit?: number
          offset?: number
        }) => Promise<{
          location: LocationPublicRef
          data: OrchestrationBlackboardListResponse
        }>
        blackboardHistory: (input: {
          location?: { directory?: string }
          runID: string
          scope: string
          key: string
        }) => Promise<{
          location: LocationPublicRef
          data: OrchestrationBlackboardItemView[]
        }>
        cancelTask: (input: {
          location?: { directory?: string }
          taskID: OrchestrationTaskID
          reason: string
        }) => Promise<{
          location: LocationPublicRef
          data: OrchestrationTaskView
        }>
        capabilities: (input?: {
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: OrchestrationCapabilityView[]
        }>
        context: (input?: {
          location?: { directory?: string }
          sessionID?: string
        }) => Promise<{
          location: LocationPublicRef
          data: OrchestrationContextDiagnostics | null
        }>
        diagnostics: (input?: {
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: OrchestrationRegistryDiagnostics
        }>
        memory: (input?: {
          location?: { directory?: string }
          sessionID?: string
          query?: string
          category?: "user" | "project" | "semantic" | "episodic" | "procedural" | "failure" | "working" | "mission" | "skill" | "shared" | "temporal" | "artifact"
          scope?: string
          limit?: number
        }) => Promise<{
          location: LocationPublicRef
          data: OrchestrationMemorySearchResponse
        }>
        node: (input: {
          nodeID: string
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: OrchestrationNode | null
        }>
        recovery: (input: {
          runID: string
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: OrchestrationFailureRecord[]
        }>
        recoveryHistory: (input?: {
          location?: { directory?: string }
          limit?: number
        }) => Promise<{
          location: LocationPublicRef
          data: OrchestrationRecoveryHistory
        }>
        recoveryInsight: (input: {
          runID: string
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: OrchestrationRecoveryInsight
        }>
        run: (input: {
          runID: string
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: OrchestrationManifest | null
        }>
        runs: (input: {
          location?: { directory?: string }
          sessionID: string
        }) => Promise<{
          location: LocationPublicRef
          data: OrchestrationManifest[]
        }>
        steer: (input: {
          location?: { directory?: string }
          sessionID?: SessionID
          runID?: OrchestrationRunID
          expectedRevision: OrchestrationRevision
          amendment: string
          objective?: string
          modeOverride?: OrchestrationExecutiveMode
          confirmedAssumptions?: string[]
          falsifiedAssumptions?: string[]
          addedAssumptions?: OrchestrationAssumption[]
          extraChecks?: string[]
        }) => Promise<{
          location: LocationPublicRef
          data: OrchestrationSteerContractResponse
        }>
        svg: (input: {
          runID: string
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: {
            svg: string
          } | null
        }>
        tasks: (input: {
          runID: string
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: OrchestrationTaskView[]
        }>
        why: (input?: {
          location?: { directory?: string }
          sessionID?: string
          runID?: string
          prompt?: string
        }) => Promise<{
          location: LocationPublicRef
          data: OrchestrationExecutiveWhyView | null
        }>
      }
      persistentPty: {
        connectToken: (input: {
          ptyID: string
          "x-opencode-ticket"?: string
        }) => Promise<PtyTicketConnectToken>
        create: (input: {
          sessionID: string
          command?: string
          args: string[]
          cwd?: string
          title: string
          env: Record<string, string>
          size?: {
            cols: number
            rows: number
          }
        }) => Promise<PersistentPtyInfo>
        get: (input: {
          ptyID: string
        }) => Promise<PersistentPtyInfo>
        handoff: (input?: {}) => Promise<{
          handoff: PersistentPtyHandoff | null
        }>
        list: (input: {
          sessionID: string
        }) => Promise<PersistentPtyInfo[]>
        read: (input: {
          sessionID: string
          lines?: number
        }) => Promise<PersistentPtyReadResult | null>
        remove: (input: {
          ptyID: string
        }) => Promise<void>
        shutdown: (input?: {}) => Promise<void>
        snapshot: (input: {
          ptyID: string
        }) => Promise<PersistentPtySnapshot>
        update: (input: {
          ptyID: string
          attachmentID?: string
          size?: {
            cols: number
            rows: number
          }
          title?: string | null
        }) => Promise<PersistentPtyInfo>
      }
      push: {
        device: {
          register: (input: {
            deviceID: string
            callbackURL: string
            expiresAt: number
            publicKey: string
            platform: PushPlatform
            name: string
            settings?: PushDeviceSettings
          }) => Promise<PushRegistered>
          remove: (input: {
            deviceID: string
          }) => Promise<void>
          session: {
            remove: (input: {
              deviceID: string
              sessionID: string
            }) => Promise<void>
            set: (input: {
              deviceID: string
              sessionID: string
              level: PushLevel
              until?: number
            }) => Promise<PushBell>
          }
          update: (input: {
            deviceID: string
            paused?: boolean
            settings?: PushDeviceSettings
          }) => Promise<PushDevice>
        }
        get: (input?: {}) => Promise<PushInfo>
        session: {
          remove: (input: {
            sessionID: string
          }) => Promise<void>
          set: (input: {
            sessionID: string
            level: PushLevel
            until?: number
          }) => Promise<PushBell>
        }
        settings: {
          set: (input: {
            paused: boolean
            until?: number
          }) => Promise<PushSettings>
        }
      }
      runtime: {
        cancel: (input: {
          operationID: string
        }) => Promise<{
          cancelled: boolean
        }>
        operations: (input?: {
          status?: "queued" | "running" | "done" | "failed" | "cancelled" | "interrupted"
        }) => Promise<RuntimeOperation[]>
        prioritize: (input: {
          class: RuntimeOperationClass
          boosted: boolean
        }) => Promise<RuntimeStatus>
        saveViewState: (input: {
          sessionID: string
          state: RuntimeViewState
          revision: number
        }) => Promise<RuntimeViewStateWrite>
        status: (input?: {}) => Promise<RuntimeStatus>
        viewState: (input: {
          sessionID: string
        }) => Promise<RuntimeViewStateRecord>
      }
      server: {
        change: {
          list: (input: {
            sessionID: string
            limit?: number
          }) => Promise<ChangeEntry[]>
          undo: (input: {
            sessionID: string
            changeID: string
          }) => Promise<ChangeUndone>
        }
        gateway: {
          account: (input: {
            location?: { directory?: string }
            id: string
            action: "test" | "enable" | "disable" | "remove"
          }) => Promise<{
            location: LocationPublicRef
            data: GatewayResult
          }>
          finish: (input: {
            location?: { directory?: string }
            attempt: string
            code?: string
          }) => Promise<{
            location: LocationPublicRef
            data: GatewaySignInState
          }>
          import: (input: {
            location?: { directory?: string }
            provider: "codex"
          }) => Promise<{
            location: LocationPublicRef
            data: GatewayResult
          }>
          key: (input: {
            location?: { directory?: string }
            provider: string
            key?: string
            name?: string
            url?: string
          }) => Promise<{
            location: LocationPublicRef
            data: GatewayResult
          }>
          refresh: (input?: {
            location?: { directory?: string }
          }) => Promise<{
            location: LocationPublicRef
            data: GatewayResult
          }>
          service: (input: {
            location?: { directory?: string }
            action: "start" | "stop" | "restart" | "upgrade"
          }) => Promise<{
            location: LocationPublicRef
            data: GatewayResult
          }>
          setup: (input?: {
            location?: { directory?: string }
            url?: string
            key?: string
          }) => Promise<{
            location: LocationPublicRef
            data: GatewayResult
          }>
          signin: (input: {
            location?: { directory?: string }
            provider: string
          }) => Promise<{
            location: LocationPublicRef
            data: GatewaySignIn
          }>
          status: (input?: {
            location?: { directory?: string }
          }) => Promise<{
            location: LocationPublicRef
            data: GatewayStatus
          }>
          usage: (input?: {
            location?: { directory?: string }
            days?: "1" | "7" | "30"
          }) => Promise<{
            location: LocationPublicRef
            data: GatewayUsage
          }>
        }
        memory: {
          import: (input?: {
            repo?: string | null
          }) => Promise<{
            added: Record<string, number | "Infinity" | "-Infinity" | "NaN">
          }>
          list: (input?: {
            scope?: string
          }) => Promise<MemoryEntry[]>
        }
        packs: {
          apply: (input: {
            packName: string
          }) => Promise<PacksApplied>
          list: (input?: {}) => Promise<PacksEntry[]>
        }
        setup: {
          export: (input?: {}) => Promise<SetupBundle>
          import: (input: {
            version: 1
            exportedAt: string
            credentialsIncluded: false
            config: Record<string, unknown>
            skills: Array<{
              name: string
              sourceUrl?: string | null
              sha256: string
            }>
            recipes: Array<{
              name: string
              markdown: string
            }>
            memoryNotes: Array<{
              key: string
              scope: string
              content: string
            }>
          }) => Promise<{
            memoryAdded: number | "Infinity" | "-Infinity" | "NaN"
            skillsToScan: Array<{
              name: string
              sourceUrl?: string | null
              sha256: string
              installed: boolean
            }>
            config: Record<string, unknown>
          }>
        }
        skillpool: {
          list: (input?: {}) => Promise<SkillPoolEntry[]>
          pin: (input: {
            name: string
            hash: string
          }) => Promise<{
            ok: boolean
          }>
          state: (input: {
            name: string
            hash: string
            state: "active" | "library" | "disabled" | "draft"
          }) => Promise<{
            ok: boolean
          }>
        }
        versions: {
          list: (input?: {
            limit?: number
          }) => Promise<VersionsEntry[]>
          preview: (input: {
            versionID: string
          }) => Promise<VersionsPreview>
          rollback: (input: {
            versionID: string
          }) => Promise<VersionsRollback>
          status: (input?: {}) => Promise<VersionsStatus>
        }
      }
      session: {
        asset: (input: {
          sessionID: string
          type?: Array<"image" | "video" | "audio" | "document">
          order?: "asc" | "desc"
          counts?: boolean
          source?: "user" | "tool" | "generated" | "reply" | "written"
          messageID?: string
          distinct?: boolean
          limit?: number
          cursor?: string
        }) => Promise<SessionAssetListResponse>
        contextRaw: (input: {
          sessionID: string
          includePrompt?: boolean
        }) => Promise<SessionContextUsageRawInfo>
        contextUsage: (input: {
          sessionID: string
          topItems?: number
          includeText?: boolean
        }) => Promise<SessionContextUsageInfo>
        export: (input: {
          sessionID: string
          sanitize?: boolean
        }) => Promise<SessionTransferData>
        import: (input: {
          info: SessionInfo
          messages: unknown[]
          location?: LocationPublicRef | null
        }) => Promise<SessionInfo>
        instructions: {
          entry: {
            list: (input: {
              sessionID: string
            }) => Promise<InstructionEntryInfo[]>
            put: (input: {
              sessionID: string
              key: string
              value: unknown
            }) => Promise<void>
            remove: (input: {
              sessionID: string
              key: string
            }) => Promise<void>
          }
        }
        log: (input: {
          sessionID: string
          after?: number
          follow?: boolean
        }) => Promise<void>
        report: (input: {
          sessionID: string
        }) => Promise<string>
        skill: (input: {
          sessionID: string
          id: SkillID
          resume?: boolean | null
        }) => Promise<void>
        stats: (input?: {
          from?: number
          to?: number
          project?: string
          timezone?: string
          tools?: "none" | "summary" | "detail"
        }) => Promise<SessionStatsInfo>
        wait: (input: {
          sessionID: string
        }) => Promise<void>
      }
      skill: {
        file: (input: {
          skillID: string
          location?: { directory?: string }
          path: string
        }) => Promise<string>
      }
      space: {
        reset: (input?: {}) => Promise<void>
        subscribe: (input: {
          stream: string
          spaces: Array<{
            space: SpaceName
            cursor: SpaceCursor1
          }>
        }) => Promise<void>
        sync: (input: {
          spaces: Array<{
            space: SpaceName
            cursor?: SpaceCursor1
          }>
        }) => Promise<{
          pages: SpacePage[]
        }>
        unsubscribe: (input: {
          stream: string
          spaces: SpaceName[]
        }) => Promise<void>
        write: (input: {
          changes: SpaceChange[]
        }) => Promise<{
          spaces: Array<{
            space: SpaceName
            revision: SpaceRevision
            cursor: SpaceCursor
          }>
        }>
      }
      usage: {
        limits: (input?: {
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: UsageLimitsInfo | null
        }>
      }
      voice: {
        models: (input?: {}) => Promise<{
          models: VoiceModel[]
          default?: string | null
        }>
        session: (input: {
          model: string
          session?: Record<string, unknown> | null
          transport: VoiceTransportInput
        }) => Promise<{
          transport: VoiceTransport
        }>
        transcribe: (input: {
          audio: string
          install?: boolean | null
        }) => Promise<{
          text: string
          missing: boolean
        }>
      }
    }
    file: {
      find: (input: {
        location?: { directory?: string }
        query: string
        type?: "file" | "directory"
        limit?: number
      }) => Promise<{
        location: LocationPublicRef
        data: FileSystemEntry[]
      }>
      list: (input?: {
        location?: { directory?: string }
        path?: string
      }) => Promise<{
        location: LocationPublicRef
        data: FileSystemEntry[]
      }>
      read: (input: {
        location?: { directory?: string }
        path: string
      }) => Promise<string>
    }
    form: {
      list: (input?: {
        location?: { directory?: string }
      }) => Promise<{
        location: LocationPublicRef
        data: FormInfo[]
      }>
    }
    integration: {
      command: {
        cancel: (input: {
          integrationID: string
          attemptID: string
          location?: { directory?: string }
        }) => Promise<void>
        connect: (input: {
          integrationID: string
          location?: { directory?: string }
          methodID: IntegrationMethodID
          label?: string | null
        }) => Promise<{
          location: LocationPublicRef
          data: IntegrationCommandAttempt
        }>
        status: (input: {
          integrationID: string
          attemptID: string
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: IntegrationCommandAttemptStatus
        }>
      }
      connect: {
        external: (input: {
          integrationID: string
          location?: { directory?: string }
          methodID: IntegrationMethodID
          answer?: FormAnswer | null
          label?: string | null
        }) => Promise<void>
        key: (input: {
          integrationID: string
          location?: { directory?: string }
          key: string
          answer?: FormAnswer | null
          label?: string | null
        }) => Promise<void>
      }
      get: (input: {
        integrationID: string
        location?: { directory?: string }
      }) => Promise<{
        location: LocationPublicRef
        data: IntegrationInfo
      }>
      list: (input?: {
        location?: { directory?: string }
      }) => Promise<{
        location: LocationPublicRef
        data: IntegrationInfo[]
      }>
      oauth: {
        cancel: (input: {
          integrationID: string
          attemptID: string
          location?: { directory?: string }
        }) => Promise<void>
        complete: (input: {
          integrationID: string
          attemptID: string
          location?: { directory?: string }
          code?: string | null
        }) => Promise<void>
        connect: (input: {
          integrationID: string
          location?: { directory?: string }
          methodID: IntegrationMethodID
          answer?: FormAnswer | null
          label?: string | null
        }) => Promise<{
          location: LocationPublicRef
          data: IntegrationAttemptEncoded
        }>
        status: (input: {
          integrationID: string
          attemptID: string
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: IntegrationAttemptStatus
        }>
      }
    }
    location: {
      get: (input?: {
        location?: { directory?: string }
      }) => Promise<LocationPublicInfo>
      reload: (input?: {}) => Promise<void>
    }
    mcp: {
      list: (input?: {
        location?: { directory?: string }
      }) => Promise<{
        location: LocationPublicRef
        data: McpServer[]
      }>
      resource: {
        catalog: (input?: {
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: McpResourceCatalog
        }>
      }
    }
    message: {
      list: (input: {
        sessionID: string
        limit?: number
        order?: "asc" | "desc"
        cursor?: string
        type?: "agent-switched" | "model-switched" | "location-switched" | "user" | "synthetic" | "system" | "skill" | "shell" | "assistant" | "compaction" | "idle"
      }) => Promise<SessionMessagesResponse>
    }
    model: {
      default: (input?: {
        location?: { directory?: string }
      }) => Promise<{
        location: LocationPublicRef
        data: ModelInfo | null
      }>
      list: (input?: {
        location?: { directory?: string }
        types?: Array<("chat" | "decision" | "image" | "video" | "realtime" | "embedding" | "transcription" | "speech") | string>
      }) => Promise<{
        location: LocationPublicRef
        data: ModelInfo[]
      }>
    }
    permission: {
      create: (input: {
        sessionID: string
        id?: PermissionID | null
        action: string
        resources: string[]
        save?: string[]
        metadata?: Record<string, unknown>
        source?: PermissionSource
        agent?: AgentID | null
      }) => Promise<{
        id: PermissionID
        effect: PermissionEffect
      }>
      get: (input: {
        sessionID: string
        requestID: string
      }) => Promise<PermissionRequest>
      list: (input: {
        sessionID: string
      }) => Promise<PermissionRequest[]>
      reply: (input: {
        sessionID: string
        requestID: string
        decision: PermissionReply
        message?: string | null
      }) => Promise<void>
      request: {
        list: (input?: {
          location?: { directory?: string }
        }) => Promise<{
          location: LocationPublicRef
          data: PermissionRequest[]
        }>
      }
      saved: {
        list: (input?: {
          projectID?: string
        }) => Promise<PermissionSavedInfo[]>
        remove: (input: {
          id: string
        }) => Promise<void>
        update: (input: {
          id: string
          action?: string | null
          resource?: string | null
        }) => Promise<PermissionSavedInfo>
      }
    }
    plugin: {
      check: (input?: {
        location?: { directory?: string }
        target?: string | null
      }) => Promise<{
        location: LocationPublicRef
        data: PluginInfo[]
      }>
      gui: (input: {
        location?: { directory?: string }
        id: string
        include?: "files"
        revision?: string
      }) => Promise<{
        location: LocationPublicRef
        data: PluginGuiBundle
      }>
      list: (input?: {
        location?: { directory?: string }
      }) => Promise<{
        location: LocationPublicRef
        data: PluginInfo[]
      }>
      update: (input: {
        location?: { directory?: string }
        targets: string[]
      }) => Promise<void>
    }
    project: {
      list: (input?: {
        archived?: boolean
      }) => Promise<Project[]>
      update: (input: {
        projectID: string
        canonical?: AbsolutePath
        name?: string
        icon?: ProjectIcon
        commands?: ProjectCommands
      }) => Promise<Project>
    }
    provider: {
      get: (input: {
        providerID: string
        location?: { directory?: string }
      }) => Promise<{
        location: LocationPublicRef
        data: ProviderInfo
      }>
      list: (input?: {
        location?: { directory?: string }
      }) => Promise<{
        location: LocationPublicRef
        data: ProviderInfo[]
      }>
    }
    pty: {
      connect: {
        token: (input: {
          ptyID: string
          location?: { directory?: string }
          "x-opencode-ticket"?: string
        }) => Promise<{
          location: LocationPublicRef
          data: PtyTicketConnectToken
        }>
      }
      create: (input?: {
        location?: { directory?: string }
        command?: string
        args?: string[]
        cwd?: string
        title?: string
        env?: Record<string, string>
      }) => Promise<{
        location: LocationPublicRef
        data: Pty
      }>
      get: (input: {
        ptyID: string
        location?: { directory?: string }
      }) => Promise<{
        location: LocationPublicRef
        data: Pty
      }>
      list: (input?: {
        location?: { directory?: string }
      }) => Promise<{
        location: LocationPublicRef
        data: Pty[]
      }>
      remove: (input: {
        ptyID: string
        location?: { directory?: string }
      }) => Promise<void>
      update: (input: {
        ptyID: string
        location?: { directory?: string }
        title?: string
        size?: {
          rows: number
          cols: number
        }
      }) => Promise<{
        location: LocationPublicRef
        data: Pty
      }>
    }
    reference: {
      list: (input?: {
        location?: { directory?: string }
      }) => Promise<{
        location: LocationPublicRef
        data: ReferenceInfo[]
      }>
    }
    rpc: {
      call: (input: {
        rpcID: string
        method: string
        location?: { directory?: string }
        input?: unknown
      }) => Promise<RpcOutput>
    }
    server: {
      connect: (input: {
        code: string
      }) => Promise<PairingSession>
      info: (input?: {}) => Promise<ServerInfo>
      pair: (input?: {}) => Promise<PairingCode>
    }
    session: {
      active: (input?: {}) => Promise<Record<string, unknown>>
      background: (input: {
        sessionID: string
      }) => Promise<void>
      command: (input: {
        sessionID: string
        name: string
        text: string
        files?: PromptInputFileAttachment[]
        agents?: PromptAgentAttachment[]
        skills?: PromptInputSkillAttachment[]
        delivery?: SessionInboxDelivery | null
      }) => Promise<void>
      compact: (input: {
        sessionID: string
        id?: SessionMessageID | null
        delivery?: SessionInboxDelivery | null
      }) => Promise<SessionInboxCompaction>
      context: (input: {
        sessionID: string
      }) => Promise<SessionMessageInfo[]>
      create: (input?: {
        id?: SessionID | null
        parentID?: SessionID | null
        title?: string | null
        agent?: AgentID | null
        model?: ModelRef | null
        location?: LocationPublicRef | null
        metadata?: SessionMetadata | null
        permissions?: PermissionRuleset | null
      }) => Promise<SessionInfo>
      diff: (input: {
        sessionID: string
        from?: string
        to?: string
        context?: number
      }) => Promise<FileDiffInfo[]>
      environment: (input: {
        sessionID: string
        variables: Record<string, string>
      }) => Promise<void>
      fork: (input: {
        sessionID: string
        before?: SessionMessageID | null
      }) => Promise<SessionInfo>
      form: {
        cancel: (input: {
          sessionID: string
          formID: string
          message?: string
        }) => Promise<void>
        create: (input: {
          sessionID: string
          id?: FormID | null
          title: string
          metadata?: FormMetadata
          fields: FormFields
        }) => Promise<FormInfo>
        get: (input: {
          sessionID: string
          formID: string
        }) => Promise<FormDetail>
        list: (input: {
          sessionID: string
        }) => Promise<FormInfo[]>
        reply: (input: {
          sessionID: string
          formID: string
          answer: FormAnswer
        }) => Promise<void>
      }
      generate: (input: {
        sessionID: string
        prompt: string
        files?: PromptInputFileAttachment[]
        skills?: PromptInputSkillAttachment[]
      }) => Promise<{
        text: string
        tokens: TokenUsageInfo
        cost: MoneyUSD
      }>
      get: (input: {
        sessionID: string
      }) => Promise<SessionInfo>
      inbox: {
        cancel: (input: {
          sessionID: string
          inboxID: string
        }) => Promise<void>
        list: (input: {
          sessionID: string
        }) => Promise<SessionInboxInfo[]>
        update: (input: {
          sessionID: string
          inboxID: string
          delivery: SessionInboxDelivery
        }) => Promise<void>
      }
      interrupt: (input: {
        sessionID: string
        resume?: boolean
      }) => Promise<SessionInterruptResponse>
      list: (input?: {
        limit?: number
        order?: "asc" | "desc"
        search?: string
        parentID?: string
        archived?: boolean
        directory?: string
        project?: string
        subpath?: string
        cursor?: string
      }) => Promise<SessionsResponse>
      message: {
        get: (input: {
          sessionID: string
          messageID: string
        }) => Promise<SessionMessageInfo>
      }
      move: (input: {
        sessionID: string
        directory: AbsolutePath
        delivery?: SessionInboxDelivery | null
      }) => Promise<void>
      prompt: (input: {
        sessionID: string
        id?: SessionMessageID | null
        text: string
        files?: PromptInputFileAttachment[]
        agents?: PromptAgentAttachment[]
        skills?: PromptInputSkillAttachment[]
        metadata?: Record<string, unknown>
        delivery?: SessionInboxDelivery | null
        resume?: boolean | null
      }) => Promise<SessionInboxUser>
      remove: (input: {
        sessionID: string
      }) => Promise<void>
      revert: {
        clear: (input: {
          sessionID: string
        }) => Promise<void>
        commit: (input: {
          sessionID: string
        }) => Promise<void>
        stage: (input: {
          sessionID: string
          messageID: SessionMessageID
          files?: boolean | null
        }) => Promise<SessionRevert>
      }
      shell: (input: {
        sessionID: string
        id?: SessionMessageID | null
        command: string
      }) => Promise<void>
      switchAgent: (input: {
        sessionID: string
        agent: AgentID
      }) => Promise<void>
      switchModel: (input: {
        sessionID: string
        model: ModelRef
      }) => Promise<void>
      synthetic: (input: {
        sessionID: string
        id?: SessionMessageID | null
        text: string
        description?: string | null
        metadata?: Record<string, unknown>
        delivery?: SessionInboxDelivery | null
        resume?: boolean | null
      }) => Promise<SessionInboxSynthetic>
      update: (input: {
        sessionID: string
        title?: string | null
        metadata?: SessionMetadata | null
        permissions?: PermissionRuleset | null
        archived?: boolean | null
      }) => Promise<void>
      view: (input: {
        sessionID: string
        idle: number
      }) => Promise<void>
    }
    shell: {
      create: (input: {
        location?: { directory?: string }
        command: string
        cwd?: string
        timeout?: number
        metadata?: Record<string, unknown>
      }) => Promise<{
        location: LocationPublicRef
        data: ShellInfo
      }>
      get: (input: {
        id: string
        location?: { directory?: string }
      }) => Promise<{
        location: LocationPublicRef
        data: ShellInfo
      }>
      list: (input?: {
        location?: { directory?: string }
      }) => Promise<{
        location: LocationPublicRef
        data: ShellInfo[]
      }>
      output: (input: {
        id: string
        location?: { directory?: string }
        cursor?: number
        limit?: number
      }) => Promise<{
        location: LocationPublicRef
        data: {
          output: string
          cursor: number
          size: number
          truncated: boolean
        }
      }>
      remove: (input: {
        id: string
        location?: { directory?: string }
      }) => Promise<void>
    }
    skill: {
      list: (input?: {
        location?: { directory?: string }
      }) => Promise<{
        location: LocationPublicRef
        data: SkillInfo[]
      }>
    }
    vcs: {
      base: (input?: {
        location?: { directory?: string }
      }) => Promise<{
        location: LocationPublicRef
        data: VcsBase | null
      }>
      branch: {
        list: (input?: {
          location?: { directory?: string }
          search?: string
          limit?: number
        }) => Promise<{
          location: LocationPublicRef
          data: VcsBranchList
        }>
      }
      diff: (input: {
        location?: { directory?: string }
        mode: "working" | "branch" | "committed"
        base?: string
        context?: number
        untracked?: "files" | "folders"
      }) => Promise<{
        location: LocationPublicRef
        data: FileDiffInfo[]
      }>
      get: (input?: {
        location?: { directory?: string }
      }) => Promise<{
        location: LocationPublicRef
        data: VcsInfo
      }>
      init: (input?: {
        location?: { directory?: string }
        provider?: string
      }) => Promise<void>
      status: (input?: {
        location?: { directory?: string }
      }) => Promise<{
        location: LocationPublicRef
        data: VcsFileStatus[]
      }>
    }
    websearch: {
      providers: (input?: {
        location?: { directory?: string }
      }) => Promise<{
        location: LocationPublicRef
        data: WebSearchProvider[]
      }>
      query: (input: {
        location?: { directory?: string }
        query: string
        providerID?: WebSearchID
      }) => Promise<{
        location: LocationPublicRef
        data: WebSearchResponseEncoded
      }>
    }
    worktree: {
      create: (input: {
        projectID: ProjectID
        from?: AbsolutePath
        branch?: string
        directory?: AbsolutePath
        name?: string
      }) => Promise<WorktreeInfo>
      list: (input: {
        projectID: string
      }) => Promise<WorktreeList>
      refresh: (input: {
        projectID: ProjectID
      }) => Promise<void>
      remove: (input: {
        projectID: ProjectID
        directory: AbsolutePath
        force: boolean
      }) => Promise<void>
    }
  }

  export const contract: string
  export const client: Client
  export const IMAGE_BOUNDS: string
  export const FOCUS_INPUT: string
  export const FENCE_NODE: string
  export const KEEP: Render
  export const HIDE: Render

  export function define(setup: (setup: Setup) => void): PluginDefinition
  export function span(text: string, style?: SpanStyle): Span
  export function text(content: string | Span[], props?: TextProps): Node
  export function column(children: Node[], props?: BoxProps): Node
  export function row(children: Node[], props?: BoxProps): Node
  /**
   * A slot or route render of `node`; the host draws it with the node kinds a render takes (box, text, slot,
   * markdown and spinner).
   */
  export function show(node: Node): Render
  export function command(name: string, input?: string): Action
  export function click(name: string, input?: string): Click
  /** Starts `f(...)` as a task of its own, from a handler, a task or setup; it runs until it ends or waits. */
  export function spawn<Args extends unknown[]>(f: (...args: Args) => void | Promise<void>, ...args: Args): void
  /**
   * Runs each function as a task and waits until all settle: resolves to their values in order, or rejects with the
   * first error.
   */
  export function all<T extends readonly (() => unknown)[]>(
    fns: readonly [...T],
  ): Promise<{ -readonly [K in keyof T]: Awaited<ReturnType<T[K]>> }>
  /**
   * Waits `ms` milliseconds on the host's clock, at least 20 and a part of one kept (`Infinity` waits for ever).
   * Rejects when the host takes no timer (32 of the plugin wait) or cancels it (`AbortError`).
   */
  export function sleep(ms: number): Promise<void>
  /**
   * Runs `f(host)` every `ms` milliseconds in a task of its own, until `f` returns `false` or a sleep
   * fails. Started from a mount's handler, it is that mount's and ends when the mount closes.
   */
  export function every(ms: number, f: (host: Host) => boolean | void | Promise<boolean | void>): void
}
