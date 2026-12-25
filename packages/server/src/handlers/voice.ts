import { LocationServiceMap } from "@opencode/core/location-service-map"
import { CapabilityRuntime } from "@opencode/core/orchestration/capability-runtime"
import { LaptopSpeech } from "@opencode/core/orchestration/laptop/speech"
import { Voice } from "@opencode/core/voice"
import { InvalidRequestError, ServiceUnavailableError } from "@opencode/protocol/errors"
import { Global } from "@opencode/util/global"
import { Effect } from "effect"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { HttpServerRequest } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../api"
import { locationErrors, requestRef } from "../location"
import { originOf } from "./evolution"

const MAX_AUDIO = 30 * 1024 * 1024

export const VoiceHandler = HttpApiBuilder.group(Api, "server.voice", (handlers) =>
  Effect.gen(function* () {
    const global = yield* Global.Service
    const locations = yield* LocationServiceMap.Service
    const withVoice = <A, E>(run: (voice: Voice.Interface) => Effect.Effect<A, E>) =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest
        const services = locations.get(requestRef(request, global.config))
        return yield* Voice.Service.use(run).pipe(Effect.provide(services))
      }).pipe(locationErrors)
    return handlers
      .handle(
        "voice.models",
        Effect.fn("server.voice.models")(function* () {
          return { data: yield* withVoice((voice) => voice.models()) }
        }),
      )
      .handle(
        "voice.session",
        Effect.fn("server.voice.session")(function* (request) {
          const transport = yield* withVoice((voice) =>
            voice.session(request.payload).pipe(
              Effect.mapError((error) =>
                error._tag === "Voice.InvalidRequestError"
                  ? new InvalidRequestError({ message: error.message })
                  : new ServiceUnavailableError({
                      message: error.message,
                      service: error.service,
                    }),
              ),
            ),
          )
          return { data: { transport } }
        }),
      )
      .handle(
        "voice.transcribe",
        Effect.fn("server.voice.transcribe")(function* (request) {
          if (request.payload.audio.length > MAX_AUDIO)
            return yield* new InvalidRequestError({ message: "The recording is too long" })
          const unavailable = (error: { readonly message: string }) =>
            new ServiceUnavailableError({ message: error.message, service: "whisper.cpp" })
          if (!CapabilityRuntime.whisperBinary())
            return yield* new ServiceUnavailableError({
              message:
                "Voice needs whisper.cpp: install it so that `whisper-cli` is on the PATH (Homebrew: brew install whisper-cpp)",
              service: "whisper.cpp",
            })
          if (!CapabilityRuntime.locate("whisper") && request.payload.install) {
            const headers = (yield* HttpServerRequest.HttpServerRequest).headers
            if (originOf(headers) !== "trusted_ui")
              return yield* new InvalidRequestError({
                message: "Only the person's own interface can install speech-to-text",
              })
            yield* CapabilityRuntime.provision("whisper-model").pipe(Effect.mapError(unavailable))
          }
          const whisper = CapabilityRuntime.locate("whisper")
          if (!whisper) return { data: { text: "", missing: true } }
          const text = yield* Effect.acquireUseRelease(
            Effect.promise(() => fs.mkdtemp(path.join(os.tmpdir(), "opencode-voice-"))),
            (folder) =>
              Effect.promise(() =>
                fs.writeFile(path.join(folder, "voice.wav"), Buffer.from(request.payload.audio, "base64"), {
                  mode: 0o600,
                }),
              ).pipe(
                Effect.andThen(LaptopSpeech.transcribe(path.join(folder, "voice.wav"), whisper.extra?.model)),
                Effect.mapError(unavailable),
              ),
            (folder) => Effect.promise(() => fs.rm(folder, { recursive: true, force: true })),
          )
          return { data: { text, missing: false } }
        }),
      )
  }),
)
