export type ExampleLanguage = 'curl' | 'powershell' | 'python' | 'javascript'
export interface ExampleOptions { baseUrl: string; model: string; stream: boolean }

const shellQuote = (value: string) => `'${value.replace(/'/g, `'"'"'`)}'`
const psQuote = (value: string) => `'${value.replace(/'/g, "''")}'`

// 示例统一使用占位密钥，不读取或嵌入管理凭据和上游密钥。
export function createExample(language: ExampleLanguage, options: ExampleOptions): string {
  const endpoint = options.baseUrl.replace(/\/$/, '') + '/chat/completions'
  const payload = { model: options.model, messages: [{ role: 'user', content: '你好' }], stream: options.stream, max_tokens: 2048 }
  const json = JSON.stringify(payload, null, 2)
  if (language === 'curl') return `curl${options.stream ? ' -N' : ''} ${shellQuote(endpoint)} \\\n  -H 'Authorization: Bearer YOUR_API_KEY' \\\n  -H 'Content-Type: application/json' \\\n  -d ${shellQuote(json)}`

  if (language === 'powershell') {
    const setup = `$apiKey = 'YOUR_API_KEY'\n$body = ${psQuote(json)}\n$client = [System.Net.Http.HttpClient]::new()\n$client.DefaultRequestHeaders.Authorization =\n  [System.Net.Http.Headers.AuthenticationHeaderValue]::new('Bearer', $apiKey)\n$content = [System.Net.Http.StringContent]::new(\n  $body, [System.Text.Encoding]::UTF8, 'application/json'\n)`
    return `Add-Type -AssemblyName System.Net.Http\n${setup}\ntry {\n  $request = [System.Net.Http.HttpRequestMessage]::new(\n    [System.Net.Http.HttpMethod]::Post, ${psQuote(endpoint)}\n  )\n  $request.Content = $content\n  $response = $client.SendAsync(\n    $request, [System.Net.Http.HttpCompletionOption]::ResponseHeadersRead\n  ).GetAwaiter().GetResult()\n  $response.EnsureSuccessStatusCode() | Out-Null\n${options.stream ? `  $reader = [System.IO.StreamReader]::new(\n    $response.Content.ReadAsStreamAsync().GetAwaiter().GetResult()\n  )\n  while (!$reader.EndOfStream) { $reader.ReadLine() }` : `  $result = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult() |\n    ConvertFrom-Json\n  $result.choices[0].message.content`}\n} finally {\n  $client.Dispose()\n}`
  }

  if (language === 'python') {
    return `import json\nimport urllib.request\n\napi_key = 'YOUR_API_KEY'\npayload = {\n    "model": ${JSON.stringify(options.model)},\n    "messages": [{"role": "user", "content": "你好"}],\n    "stream": ${options.stream ? 'True' : 'False'},\n    "max_tokens": 2048,\n}\nrequest = urllib.request.Request(\n    ${JSON.stringify(endpoint)},\n    data=json.dumps(payload).encode('utf-8'),\n    headers={\n        'Authorization': f'Bearer {api_key}',\n        'Content-Type': 'application/json',\n    },\n)\nwith urllib.request.urlopen(request, timeout=120) as response:\n${options.stream ? `    for line in response:\n        line = line.decode('utf-8').strip()\n        if not line.startswith('data:'):\n            continue\n        data = line[5:].strip()\n        if data == '[DONE]':\n            break\n        event = json.loads(data)\n        if event.get('error'):\n            raise RuntimeError(event['error'])\n        for choice in event.get('choices', []):\n            print(choice.get('delta', {}).get('content') or '', end='', flush=True)` : `    result = json.load(response)\n    print(result['choices'][0]['message']['content'])`}`
  }

  return `const apiKey = 'YOUR_API_KEY'\nconst response = await fetch(${JSON.stringify(endpoint)}, {\n  method: 'POST',\n  headers: {\n    Authorization: \`Bearer \${apiKey}\`,\n    'Content-Type': 'application/json',\n  },\n  body: JSON.stringify(${json}),\n})\n\nif (!response.ok) throw new Error(await response.text())\n${options.stream ? `// 流式解码保留跨分块的中文字符，输出原始 SSE 事件。\nconst reader = response.body.getReader()\nconst decoder = new TextDecoder()\nwhile (true) {\n  const { value, done } = await reader.read()\n  if (done) break\n  console.log(decoder.decode(value, { stream: true }))\n}\nconsole.log(decoder.decode())` : `const result = await response.json()\nconsole.log(result.choices[0].message.content)`}`
}
