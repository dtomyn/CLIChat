// Starting Windows PowerShell (powershell.exe) from Lumen.
// When Lumen itself was started from PowerShell 7 (a pwsh terminal, or GitHub's Windows test machines), its environment
// holds PowerShell 7's module path. Windows PowerShell would then try PowerShell 7's own copies of its built-in modules
// (Microsoft.PowerShell.Security and others), which it can't load, and commands such as ConvertTo-SecureString fail.
// Without the variable, Windows PowerShell uses its own module path.

// The environment to start powershell.exe with: `env` (Lumen's own by default) without PSModulePath, however it is
// spelled. `env` itself is left as it was.
function windowsPowerShellEnv(env = process.env) {
  const out = {};
  for (const [k, v] of Object.entries(env)) if (k.toLowerCase() !== 'psmodulepath') out[k] = v;
  return out;
}

module.exports = { windowsPowerShellEnv };
