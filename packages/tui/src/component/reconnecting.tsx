import { RGBA } from "@opentui/core"
import { useTheme } from "../context/theme"
import { useConfig } from "../config"
import { BotSprite } from "./companion"

export function Reconnecting(props: { managed?: boolean }) {
  const theme = useTheme()
  const config = useConfig().data

  return (
    <box
      position="absolute"
      zIndex={10_000}
      top={0}
      right={0}
      bottom={0}
      left={0}
      backgroundColor={RGBA.fromInts(0, 0, 0, 150)}
      alignItems="center"
      justifyContent="center"
    >
      <box
        width={48}
        maxWidth="90%"
        flexDirection="column"
        backgroundColor={theme.background.raised.base}
        paddingTop={1}
        paddingBottom={1}
        paddingLeft={2}
        paddingRight={2}
        gap={1}
        alignItems="center"
      >
        <BotSprite theme={theme} skin="Ethereal" role="Recovery" activity="Repairing" moving={config.animations ?? true} width={12} height={6} />
        <text fg={theme.text.base}>{props.managed ? "Restarting service…" : "Connection lost…"}</text>
        <text fg={theme.text.muted}>
          {props.managed
            ? "Your session will resume automatically."
            : "Reconnecting to the server automatically."}
        </text>
      </box>
    </box>
  )
}
