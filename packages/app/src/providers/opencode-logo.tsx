export function OpenCodeLogo(props: { class?: string }) {
  return (
    <svg
      data-component="opencode-logo"
      aria-hidden="true"
      class={props.class}
      viewBox="0 0 16 16"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path d="M6 2h1v3h1v-3h1v3h1v-3h1v4h-2v2h-1v-2h-2z" fill="#22b57f" />
      <path d="M8 8h1v6h-4v-4h3zM6 11v2h2v-2z" fill="currentColor" fill-rule="evenodd" />
    </svg>
  )
}
