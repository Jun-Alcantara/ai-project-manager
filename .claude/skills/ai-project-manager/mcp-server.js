const readline = require("readline");
const path = require("path");
const fs = require("fs");

// ── Config ────────────────────────────────────────────────────────────────
const API_URL = (process.env.API_URL || "http://localhost:3001").replace(
  /\/$/,
  ""
);
const API_TOKEN = process.env.API_TOKEN || "";
const PROJECT_DIR = process.env.PROJECT_DIR || process.cwd();
const CONFIG_FILE = path.join(PROJECT_DIR, ".ai-project-manager.json");

// ── JSON-RPC helpers ──────────────────────────────────────────────────────
const rl = readline.createInterface({ input: process.stdin });
let buffer = "";

function logStderr(msg) {
  process.stderr.write(`[ai-project-manager] ${msg}\n`);
}

function send(response) {
  const json = JSON.stringify(response);
  process.stdout.write(json + "\n");
  logStderr("→ " + json.slice(0, 200));
}

function readConfig() {
  try {
    if (!fs.existsSync(CONFIG_FILE)) return null;
    const raw = fs.readFileSync(CONFIG_FILE, "utf-8");
    return JSON.parse(raw);
  } catch (err) {
    logStderr(`Failed to read config: ${err.message}`);
    return null;
  }
}

function writeConfig(projectId) {
  const data = { projectId, createdAt: new Date().toISOString() };
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(data, null, 2) + "\n");
  logStderr(`Wrote config: ${CONFIG_FILE}`);
  return data;
}

// ── API client ────────────────────────────────────────────────────────────
async function apiRequest(method, endpoint) {
  const url = `${API_URL}${endpoint}`;
  logStderr(`API ${method} ${url}`);

  try {
    const res = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${API_TOKEN}`,
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(10000),
    });

    if (res.status === 204) return null;

    const contentType = res.headers.get("content-type") || "";
    const body = contentType.includes("application/json")
      ? await res.json()
      : await res.text();

    if (!res.ok) {
      const msg =
        typeof body === "object" && body.message
          ? body.message
          : `HTTP ${res.status}`;
      throw new Error(msg);
    }

    return body;
  } catch (err) {
    if (err.name === "TimeoutError")
      throw new Error(`Backend unreachable: ${API_URL}`);
    throw err;
  }
}

async function checkApiConnectivity() {
  try {
    const user = await apiRequest("GET", "/api/projects");
    return { reachable: true, auth_valid: Array.isArray(user), error: null };
  } catch (err) {
    return { reachable: false, auth_valid: false, error: err.message };
  }
}

async function validateProject(projectId) {
  const project = await apiRequest("GET", `/api/projects/${projectId}`);
  return project;
}

// ── Tool definitions ──────────────────────────────────────────────────────
function getTools() {
  const config = readConfig();
  const hasProject = config && config.projectId;
  const configPath = CONFIG_FILE;

  const always = [
    {
      name: "diagnostics",
      description: `Get a health report for the ai-project-manager plugin. Reports connectivity to the backend, whether this directory is linked to a project, and the config file path (${configPath}). Use this to troubleshoot any issues.`,
      inputSchema: {
        type: "object",
        properties: {},
      },
    },
  ];

  const unconfigured = hasProject
    ? []
    : [
        {
          name: "setup_project",
          description: `Link this directory to a project in the AI Project Manager web app. After calling this, all project management tools become available. You need the project's ID — find it in the web app under the project's URL (/projects/<ID>). The config file is written to ${configPath}.`,
          inputSchema: {
            type: "object",
            properties: {
              projectId: {
                type: "string",
                description:
                  "The UUID of the project from the AI Project Manager web app",
              },
            },
            required: ["projectId"],
          },
        },
      ];

  const configured = hasProject
    ? [
        {
          name: "get_project_info",
          description:
            "Get information about the linked project including its name, description, and kanban board count.",
          inputSchema: {
            type: "object",
            properties: {},
          },
        },
        {
          name: "kanban",
          description: `Manage kanban boards for the linked project. Actions:
- list_boards: get all boards (id, name, description)
- get_board: get a single board with all columns and tasks (requires boardId)

More actions (create, update, delete, move) will be available in future versions.`,
          inputSchema: {
            type: "object",
            properties: {
              action: {
                type: "string",
                description: "The action to perform",
                enum: ["list_boards", "get_board"],
              },
              boardId: {
                type: "string",
                description: "Board ID (required for get_board)",
              },
            },
            required: ["action"],
          },
        },
      ]
    : [];

  return [...always, ...unconfigured, ...configured];
}

// ── Tool handlers ─────────────────────────────────────────────────────────
async function handleToolCall(name, args) {
  switch (name) {
    case "diagnostics": {
      const config = readConfig();
      const connectivity = await checkApiConnectivity();
      return {
        plugin_version: "0.1.0",
        api_url: API_URL,
        api_reachable: connectivity.reachable,
        api_auth_valid: connectivity.auth_valid,
        api_error: connectivity.error,
        config_file: {
          path: CONFIG_FILE,
          exists: config !== null,
          valid: config && config.projectId ? true : false,
        },
        project: config?.projectId
          ? { id: config.projectId, linked_at: config.createdAt }
          : {
              hint: 'Call setup_project with the project ID from the web app. Find it at your-ai-pm-instance/projects/<ID>.',
            },
      };
    }

    case "setup_project": {
      // Validate the project exists in the backend
      const project = await validateProject(args.projectId);
      const config = writeConfig(args.projectId);
      // Notify client to re-fetch tool list
      send({ jsonrpc: "2.0", method: "notifications/tools/list_changed" });
      return {
        success: true,
        project: {
          id: project.id,
          name: project.name,
          description: project.description,
        },
        config_file: CONFIG_FILE,
        message:
          "This directory is now linked. All project management tools are available.",
      };
    }

    case "get_project_info": {
      const config = readConfig();
      if (!config?.projectId)
        return { error: "No project linked. Run setup_project first." };
      const project = await validateProject(config.projectId);
      const boards = await apiRequest(
        "GET",
        `/api/projects/${config.projectId}/kanban/boards`
      );
      return {
        id: project.id,
        name: project.name,
        description: project.description,
        boards_count: Array.isArray(boards) ? boards.length : 0,
      };
    }

    case "kanban": {
      const config = readConfig();
      if (!config?.projectId)
        return { error: "No project linked. Run setup_project first." };

      const projectId = config.projectId;

      switch (args.action) {
        case "list_boards": {
          const boards = await apiRequest(
            "GET",
            `/api/projects/${projectId}/kanban/boards`
          );
          return {
            boards: (boards || []).map((b) => ({
              id: b.id,
              name: b.name,
              description: b.description,
            })),
          };
        }
        case "get_board": {
          if (!args.boardId)
            return { error: "boardId is required for get_board" };
          const board = await apiRequest(
            "GET",
            `/api/projects/${projectId}/kanban/boards/${args.boardId}`
          );
          return board;
        }
        default:
          return {
            error: `Unknown kanban action: ${args.action}. Supported: list_boards, get_board`,
          };
      }
    }

    default:
      return { error: `Unknown tool: ${name}` };
  }
}

// ── MCP message handler ───────────────────────────────────────────────────
async function handleMessage(msg) {
  const { method, id, params } = msg;

  switch (method) {
    case "initialize":
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: {
            name: "ai-project-manager",
            version: "0.1.0",
          },
          instructions:
            "This plugin connects Claude Code to the AI Project Manager web app. " +
            "Use the `diagnostics` tool to check connectivity. " +
            "If no project is linked, use `setup_project` with a project ID from the web app.",
        },
      };

    case "notifications/initialized":
      return null; // no response needed for notifications

    case "tools/list":
      return {
        jsonrpc: "2.0",
        id,
        result: { tools: getTools() },
      };

    case "tools/call": {
      const toolName = params?.name;
      const toolArgs = params?.arguments ?? {};

      if (!toolName) {
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32602, message: "Missing tool name" },
        };
      }

      try {
        const result = await handleToolCall(toolName, toolArgs);

        if (result?.error) {
          return {
            jsonrpc: "2.0",
            id,
            result: {
              content: [{ type: "text", text: JSON.stringify(result) }],
              isError: true,
            },
          };
        }

        return {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
          },
        };
      } catch (err) {
        logStderr(`Tool error [${toolName}]: ${err.message}`);
        return {
          jsonrpc: "2.0",
          id,
          result: {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    error: err.message,
                    tool: toolName,
                    hint:
                      err.message.includes("unreachable")
                        ? `Check that your AI Project Manager backend is running at ${API_URL}`
                        : err.message.includes("401")
                          ? "Your API token may be expired. Generate a new one in the web app (Project → Settings → MCP) and re-enable the plugin."
                          : null,
                  },
                  null,
                  2
                ),
              },
            ],
            isError: true,
          },
        };
      }
    }

    default:
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Method not found: ${method}` },
      };
  }
}

// ── Main loop ─────────────────────────────────────────────────────────────
logStderr("Starting ai-project-manager MCP server");
logStderr(`API: ${API_URL}`);
logStderr(`Project dir: ${PROJECT_DIR}`);
logStderr(`Config file: ${CONFIG_FILE}`);

rl.on("line", (line) => {
  buffer += line;
  try {
    const msg = JSON.parse(buffer);
    buffer = "";
    logStderr("← " + JSON.stringify(msg).slice(0, 200));
    handleMessage(msg).then((response) => {
      if (response !== null) send(response);
    });
  } catch {
    // Incomplete JSON, wait for more lines
  }
});

rl.on("close", () => {
  logStderr("stdin closed, shutting down");
  process.exit(0);
});

process.on("SIGTERM", () => {
  logStderr("SIGTERM received, shutting down");
  process.exit(0);
});
