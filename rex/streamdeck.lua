-- Adds "Pin Pane to Stream Deck" to Rex's command palette.
-- scripts/install.sh loads it from ~/.config/rex/init.lua with dofile().
--
-- The action leaves a request for the Rex Deck plugin, which then lights up the
-- free thread keys so you can press the one that should hold this pane.

local function state_dir()
  local base = os.getenv("XDG_STATE_HOME") or (os.getenv("HOME") .. "/.local/state")
  return base .. "/rex-deck"
end

rex.action{
  name = "streamdeck_pin",
  title = "Pin Pane to Stream Deck",
  category = "Stream Deck",
  description = "Choose a Stream Deck key for the focused pane.",
  keywords = "rex deck elgato key",
  run = function(ctx)
    if not ctx.block_id then error("No pane is focused", 0) end
    local dir = state_dir()
    local made, err = rex.exec{ "mkdir", "-p", dir }
    if not made or not made.ok then error("Can't create " .. dir .. ": " .. tostring(err or made.stderr), 0) end
    local path = dir .. "/pin-request.json"
    local temporary = path .. ".tmp"
    local file = assert(io.open(temporary, "w"))
    file:write(rex.json.encode({ blockId = ctx.block_id, requestedAt = os.date("!%Y-%m-%dT%H:%M:%SZ") }))
    file:close()
    assert(os.rename(temporary, path))
  end,
}
