// The web surface and its MCP resource are served from the same origin.
export const getMcpUrl = () => new URL('/mcp', window.location.origin).href;

export function getMcpSetup(client, mcpUrl) {
  const codex = client === 'codex';
  const claude = client === 'claude';
  const name = codex ? 'Codex' : claude ? 'Claude Code' : 'este cliente';
  const register = codex ? `codex mcp add bardo --url ${mcpUrl}`
    : claude ? `claude mcp add --transport http bardo ${mcpUrl}` : '';
  const setup = register
    ? `Si falta el servidor, ejecuta \`${register}\`. ` + (codex
      ? 'Si necesita autorización, ejecuta `codex mcp login bardo`.'
      : 'Para autorizarlo, abre /mcp en Claude Code y elige Bardo.')
    : 'Agrega un servidor remoto con transporte Streamable HTTP y autenticación OAuth usando la configuración de este cliente.';
  const prompt = [
    `Conecta Bardo a ${name} mediante MCP. La dirección del servidor es ${mcpUrl}.`,
    `Comprueba primero si esta dirección ya está configurada, incluso mediante el plugin de Bardo. Reutiliza esa conexión. ${setup} Si el nombre bardo corresponde a otra dirección, elige un nombre libre y sustitúyelo en los comandos antes de ejecutarlos.`,
    'Cuando se abra la autorización de Bardo, déjame elegir los permisos en el navegador. Para verificar la conexión basta lectura.',
    'Una vez autorizado, descubre las herramientas de Bardo y llama a connection_status sin argumentos. Dime si la conexión está autenticada y qué permisos tiene. Si el cliente necesita recargar la sesión o falla algún paso, dime dónde quedó y cómo continuarlo. Esta comprobación solo requiere consultar el estado de la conexión.',
  ].join('\n\n');
  return {prompt, commands: register};
}
