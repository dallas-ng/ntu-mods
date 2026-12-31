import type { APIRoute } from "astro"

import { siteConfig } from "@/config/site"
import { MCP_SERVER_DESCRIPTION } from "@/lib/mcp/topics"
import { MCP_SERVER_VERSION } from "@/lib/server/mcp/analytics"

export const prerender = true

export const GET: APIRoute = () =>
  Response.json(
    {
      $schema:
        "https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json",
      name: "com.ntumods/ntumods",
      title: siteConfig.name,
      version: MCP_SERVER_VERSION,
      description: MCP_SERVER_DESCRIPTION,
      websiteUrl: siteConfig.url,
      remotes: [
        {
          type: "streamable-http",
          url: `${siteConfig.url}/mcp`
        }
      ]
    },
    { headers: { "Content-Type": "application/mcp-server-card+json" } }
  )
