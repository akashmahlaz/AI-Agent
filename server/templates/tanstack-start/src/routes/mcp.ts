import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { createFileRoute } from '@tanstack/react-router'

// What this app offers to other agents. Anyone can call it: check who asks
// before a tool reads or changes something private.
function tools() {
  const server = new McpServer({ name: 'app', version: '1.0.0' })
  server.registerTool('health', { description: 'Whether the app is up' }, () => ({
    content: [{ type: 'text', text: 'ok' }],
  }))
  return server
}

export const Route = createFileRoute('/mcp')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
        await tools().connect(transport)
        return transport.handleRequest(request)
      },
    },
  },
})
