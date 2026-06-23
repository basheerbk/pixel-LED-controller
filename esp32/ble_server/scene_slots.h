#pragma once

#include <stddef.h>
#include <stdint.h>
#include <stdbool.h>

/** Persist slot wrapper JSON: {"label":"...","scene":{...}} */
bool sceneSlotSave(uint8_t slot, const char* json);

/** Load slot JSON into buf. Returns false if empty or missing. */
bool sceneSlotLoad(uint8_t slot, char* buf, size_t buflen);

/** Remove slot from NVS. */
bool sceneSlotClear(uint8_t slot);

/** True when slot has saved data. */
bool sceneSlotExists(uint8_t slot);

/** Extract scene JSON from wrapper into outScene (must hold MAX_SLOT_SCENE_BYTES). */
bool sceneSlotExtractScene(const char* wrapperJson, char* outScene, size_t outLen);

/** Read label and presetId for scene.slots.list (empty strings if absent). */
void sceneSlotMeta(uint8_t slot, char* labelOut, size_t labelLen,
                   char* presetIdOut, size_t presetLen);
