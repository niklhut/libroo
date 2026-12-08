const command = process.argv[2]
const previewName = process.argv[3]
const accountId = process.env.CLOUDFLARE_ACCOUNT_ID
const apiToken = process.env.CLOUDFLARE_API_TOKEN

if (!accountId || !apiToken) {
  throw new Error('CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are required')
}

const apiBase = `https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/workers/libroo-production/previews`
const previewNamePattern = /^pr-\d+$/

async function previewRequest(path, method) {
  const response = await fetch(`${apiBase}${path}`, {
    method,
    signal: AbortSignal.timeout(15_000),
    headers: { Authorization: `Bearer ${apiToken}` }
  })
  const body = await response.json()
  if (method === 'DELETE' && body.errors?.some(error => error.code === 10025)) {
    return null
  }
  if (!response.ok || !body.success) {
    const details = body.errors?.map(error => error.message).join('; ')
      || `${response.status} ${response.statusText}`
    throw new Error(`Worker Previews ${method} failed: ${details}`)
  }
  return body
}

async function listPreviews() {
  let page = 1
  let totalPages
  do {
    const body = await previewRequest(`?page=${page}&per_page=100`, 'GET')
    for (const preview of body.result) {
      if (previewNamePattern.test(preview.name)) {
        console.log(`libroo-preview-${preview.name}`)
      }
    }
    totalPages = body.result_info?.total_pages ?? 1
    page += 1
  } while (page <= totalPages)
}

if (command === 'list') {
  await listPreviews()
} else if (!previewNamePattern.test(previewName)) {
  throw new Error('Expected a Worker Preview name in the form pr-<number>')
} else if (command === 'delete') {
  const result = await previewRequest(`/${previewName}`, 'DELETE')
  console.log(result ? `Deleted Worker Preview ${previewName}` : `Worker Preview ${previewName} is already absent`)
} else if (command === 'verify-url') {
  const expectedUrl = process.argv[4]
  const { result: preview } = await previewRequest(`/${previewName}`, 'GET')
  if (!expectedUrl || !preview.urls?.some(url => new URL(url).origin === expectedUrl)) {
    throw new Error(`Cloudflare did not return the expected workers.dev URL for ${previewName}`)
  }
  console.log(`Verified Worker Preview URL: ${expectedUrl}`)
} else {
  throw new Error('Usage: worker-previews.mjs <list|delete|verify-url> [pr-number] [url]')
}
