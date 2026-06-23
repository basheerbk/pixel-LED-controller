# Playlist Troubleshooting Guide

## Quick Diagnostics

### 1. Check Serial Monitor
Enable Serial Monitor (115200 baud) to see real-time diagnostics:

```
[BLE] scene.slot.save: saving slot 0 (456 bytes)
[SLOT] saved slot 0 (456 bytes)  ← GOOD: Save succeeded
[SCHED] config saved (234 bytes) ← GOOD: Config persisted
```

### 2. Common Error Messages

#### "slot payload too large"
**Cause**: Scene JSON > 768 bytes  
**Solution**: Simplify the look (fewer groups, shorter text, fewer effects)

```
[BLE] scene.slot.save: payload too large (slot 0, len 892)
```

#### "schedule save failed"
**Cause**: NVS full or corrupted  
**Solution**: 
1. Check available NVS space with `nvs_stats` command (if implemented)
2. Consider erasing NVS (will reset all saved data)

```
[SCHED] save failed: NVS write error
```

#### "slot save failed"
**Cause**: NVS write error or buffer issue  
**Solution**: Check serial for specific error, may need NVS erase

```
[SLOT] save failed: NVS write error (slot 2)
```

### 3. Heap Memory Warnings

```
[WARN] Heap critically low — consider reducing scene complexity
```

**Cause**: Available heap < 20KB  
**Solution**:
- Reduce number of playlist items
- Simplify individual looks
- Reduce LED count in map
- Reboot device to reclaim fragmented memory

### 4. Disconnection During Save

**Symptoms**: BLE drops right after sending schedule.set or scene.slot.save  
**Cause**: Watchdog timeout (should be fixed in v3.8.1)  
**Check**:
1. Firmware version is 3.8.1+
2. Serial shows "[WDT] enabled (5s timeout)" on boot
3. No "Guru Meditation Error" or reboot logs

### 5. Playlist Not Running After Reboot

**Check**:
1. Serial shows: `[SCHED] playlist started` on boot
2. `enabled: true` in schedule config
3. At least one valid item with saved slot

**Debug**:
```
[SCHED] no saved playlist config  ← No playlist saved
[SCHED] slot 2 missing for item 0 ← Slot was cleared/corrupted
```

## Serial Commands for Debugging

If you want to add debug commands to the firmware, consider:

### heap.status
Return current heap stats:
```json
{
  "ok": true,
  "data": {
    "free_heap": 165448,
    "min_free_heap": 142320,
    "fragmentation": 34
  }
}
```

### nvs.stats
Return NVS partition usage:
```json
{
  "ok": true,
  "data": {
    "total_entries": 45,
    "used_entries": 12,
    "free_entries": 33
  }
}
```

## Advanced Debugging

### Enable Verbose Logging

In `config.h`, set:
```c
#define FIRMWARE_DEBUG 1
```

This enables:
- Full RX/TX traffic logging
- BLE packet details
- Map chunk debugging

### Monitor Heap Over Time

Watch for gradual heap reduction:
```
=165448 frag=34%  ← Boot
=163210 frag=35%  ← After 1 hour
=158420 frag=38%  ← After 5 hours (memory leak?)
```

Fragmentation > 50% indicates memory issues.

### NVS Corruption Recovery

If NVS is corrupted:
1. Device may fail to boot or constantly reset
2. Serial shows: `[NVS] corrupt or full — erasing and reinitializing`
3. All saved data (map, scenes, PIN, playlist) will be lost
4. Device will use defaults

## Performance Benchmarks

Typical operation times (from serial logs):

| Operation | Duration | Notes |
|-----------|----------|-------|
| Slot save (small scene ~200B) | 50-100ms | Includes JSON + NVS write |
| Slot save (large scene ~700B) | 150-300ms | May trigger watchdog feed |
| Schedule config save | 20-50ms | Just config, no scene data |
| Scene application | 10-30ms | Depends on number of LEDs |
| Playlist advance | 50-100ms | Load + parse + apply scene |

Watchdog timeout is 5 seconds, so operations < 4s are safe.

## Web App Issues

### Playlist Not Refreshing
**Cause**: Stale state in React  
**Solution**: Disconnect and reconnect to force refresh

### "Slot X is empty" Error
**Cause**: Trying to add slot to playlist that hasn't been saved  
**Solution**: Save the look to a slot first (click "Add Current Look")

### Size Limit Warning
```
Look too large for playlist slot (892 bytes). Max 768.
```
**Solution**: Reduce scene complexity before adding to playlist

## Contact Points for Issues

When reporting issues, include:
1. Firmware version (from serial boot log)
2. Full serial output during the problem
3. Heap status at time of issue
4. Steps to reproduce
5. Size of scene being saved (from serial log)
