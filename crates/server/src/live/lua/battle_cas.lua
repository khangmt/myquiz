-- Battle Mode: replaces a game's battle state only if nobody changed it since
-- it was read (optimistic lock), and keeps or clears its setup deadline.
-- KEYS[1] game:<pin>:battle  KEYS[2] battles:deadlines
-- ARGV[1] version read ("0" = none yet)  ARGV[2] new state (JSON)
-- ARGV[3] ttl s  ARGV[4] pin  ARGV[5] deadline ms ("0" = none)
-- Returns the new version, or 0 if the state moved on in between.
local v = redis.call('HGET', KEYS[1], 'v') or '0'
if v ~= ARGV[1] then return 0 end
local nv = tonumber(v) + 1
redis.call('HSET', KEYS[1], 'v', nv, 's', ARGV[2])
redis.call('EXPIRE', KEYS[1], tonumber(ARGV[3]))
if ARGV[5] ~= '0' then
  redis.call('ZADD', KEYS[2], tonumber(ARGV[5]), ARGV[4])
else
  redis.call('ZREM', KEYS[2], ARGV[4])
end
return nv
