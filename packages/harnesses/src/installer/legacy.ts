import { Effect } from "effect";
import { scanAssets, type AssetSpec, type InstallSpec } from "../shared/installer.js";

const legacyName = (value: string): string => value.replaceAll("foretext", "engram");

/** Read prior ownership markers and hook ledgers during upgrades. */
export const scanLegacyIntegration = (root: string, spec: InstallSpec) =>
  Effect.gen(function* () {
    const assets: AssetSpec[] = [];
    for (const asset of spec.assets) {
      if (asset.kind === "text") {
        assets.push({
          ...asset,
          id: legacyName(asset.id),
          beginMarker: legacyName(asset.beginMarker),
          endMarker: legacyName(asset.endMarker),
        });
      } else if (asset.kind === "jsonEntries") {
        assets.push(JSON.parse(legacyName(JSON.stringify(asset))) as AssetSpec);
      } else if (asset.kind === "file" && asset.path === "foretext-managed.json") {
        assets.push(JSON.parse(legacyName(JSON.stringify(asset))) as AssetSpec);
      }
    }
    const scan = yield* scanAssets(root, { assets });
    const sidecar = scan.states.find((state) => state.spec.kind === "file");
    // Hook groups are only ours to remove when the exact old ledger claims them.
    return {
      ...scan,
      states: scan.states.filter(
        (state) => state.spec.kind !== "jsonEntries" || sidecar?.status === "current",
      ),
    };
  });
