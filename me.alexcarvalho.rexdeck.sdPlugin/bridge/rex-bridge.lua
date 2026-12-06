-- Streams what the Stream Deck shows, one JSON object per line on stdout.
-- The plugin runs it with `rex do rex-bridge.lua --all` and restarts it when it exits.
--
--   snapshot        every session, its view, and each terminal's status, title, and directory
--   session         one session again, after its layout, labels, or focus changed
--   session_removed a session was destroyed
--   status/title/pwd one terminal reported something new
--   clients         the connected clients, used to find the local Rex app

local TERMINAL = "com.superlogical.terminal"
local RESYNC_SECONDS = 15
local SESSION_DEBOUNCE_SECONDS = 0.05

local function emit(message)
  io.stdout:write(rex.json.encode(message), "\n")
  io.stdout:flush()
end

local function block_state(session_id, block_id)
  local target = { session_id = session_id, block_id = block_id }
  local status = rex.block.call(TERMINAL, "program_status", target)
  local title = rex.block.call(TERMINAL, "title", target)
  local pwd = rex.block.call(TERMINAL, "pwd", target)
  return {
    records = status and status.records or nil,
    title = title and title.title or nil,
    pwd = pwd and pwd.pwd or nil,
  }
end

-- A connection can only read a session it is attached to, and stays attached once it is.
local attached = {}
local function session_view(session_id)
  if not attached[session_id] then
    local result = rex.call("session.attach", { session_id = session_id })
    if result then
      attached[session_id] = true
      return result.view
    end
  end
  local view, err = rex.session.view{ session_id = session_id }
  if view then
    attached[session_id] = true
  else
    attached[session_id] = nil
    emit({ type = "error", error = "can't read session " .. session_id .. ": " .. tostring(err) })
  end
  return view
end

local function session_state(session_id)
  local view = session_view(session_id)
  local blocks = {}
  if view then
    for _, window in ipairs(view.windows or {}) do
      for _, layer in ipairs(window.layers or {}) do
        for _, block in ipairs(layer.blocks or {}) do
          if block.creator_name == TERMINAL then
            blocks[block.block_id] = block_state(session_id, block.block_id)
          end
        end
      end
    end
  end
  return { session_id = session_id, label = view and view.label or nil, view = view, blocks = blocks }
end

local function clients()
  local list = rex.call("client.list")
  return list and list.clients or nil
end

local function snapshot()
  local list, err = rex.call("session.list")
  if not list then
    emit({ type = "error", error = tostring(err) })
    return
  end
  local sessions = {}
  for _, session in ipairs(list.sessions or {}) do
    table.insert(sessions, session_state(session.session_id))
  end
  emit({ type = "snapshot", sessions = sessions, clients = clients() })
end

-- Layout changes arrive in bursts, so each session is read once after its burst ends.
local pending = {}
local function refresh_session(session_id)
  if not session_id then return end
  if pending[session_id] then pending[session_id]:cancel() end
  pending[session_id] = rex.after(SESSION_DEBOUNCE_SECONDS, function()
    pending[session_id] = nil
    local state = session_state(session_id)
    if state.view then emit({ type = "session", session = state }) end
  end)
end

rex.on("block_event", function(ctx, ev)
  if ev.creator_name ~= TERMINAL then return end
  local base = { session_id = ctx.session_id, block_id = ctx.block_id }
  if ev.name == "program_status_changed" or ev.name == "program_status_removed" then
    local status = rex.block.call(TERMINAL, "program_status", base)
    base.type = "status"
    base.records = status and status.records or {}
    emit(base)
  elseif ev.name == "title_changed" then
    base.type = "title"
    base.title = ev.title
    emit(base)
  elseif ev.name == "pwd_changed" then
    base.type = "pwd"
    base.pwd = ev.pwd
    emit(base)
  end
end)

for _, name in ipairs({
  "session_view_changed", "active_window_changed", "window_label_changed",
  "session_label_changed", "block_created", "block_closed", "session_created",
}) do
  rex.on(name, function(ctx, ev)
    refresh_session(ctx.session_id or ev.session_id or (ev.session and ev.session.session_id))
  end)
end

rex.on("session_destroyed", function(ctx, ev)
  local session_id = ev.session_id or ctx.session_id
  attached[session_id or ""] = nil
  emit({ type = "session_removed", session_id = session_id })
end)

for _, name in ipairs({ "client_joined", "client_left", "client_changed" }) do
  rex.on(name, function()
    emit({ type = "clients", clients = clients() })
  end)
end

snapshot()
rex.every(RESYNC_SECONDS, snapshot)
