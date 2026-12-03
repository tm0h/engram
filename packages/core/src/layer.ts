/**
 * The main application layer: wires the NoteStore + ConfigRepo services over
 * the Node.js platform services (FileSystem, Path, Terminal, ...).
 */
import { Layer } from "effect";
import { NodeServices } from "@effect/platform-node";
import { NoteStoreLive, NoteStoreLiveAt } from "./store.js";
import { ConfigRepoLive } from "./config.js";

/** Services built on the platform layer (FileSystem/Path satisfied). */
const appServices = (store: typeof NoteStoreLive) =>
  Layer.mergeAll(store, ConfigRepoLive).pipe(Layer.provide(NodeServices.layer));

/**
 * Provides NoteStore, ConfigRepo, and the raw platform services
 * (FileSystem, Path, Terminal) for commands that need them directly.
 */
export const MainLive = Layer.mergeAll(appServices(NoteStoreLive), NodeServices.layer);

/** Main application layer pinned to a harness-provided workspace directory. */
export const MainLiveAt = (directory: string): typeof MainLive =>
  Layer.mergeAll(appServices(NoteStoreLiveAt(directory)), NodeServices.layer);
