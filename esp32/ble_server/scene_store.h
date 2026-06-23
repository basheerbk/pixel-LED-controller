#pragma once
#include <stddef.h>

// Persist / restore the active look (solid colours or effect params) in NVS.
bool sceneSave(const char* json);
bool sceneLoad(char* buf, size_t buflen);
