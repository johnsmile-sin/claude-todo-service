// AI 기능: /api/ai
// ANTHROPIC_API_KEY가 없으면 꺼진 상태로 동작한다 (status → enabled: false, 추출 → 503)
const express        = require('express');
const Anthropic      = require('@anthropic-ai/sdk').default || require('@anthropic-ai/sdk');
const { betaJSONSchemaOutputFormat } = require('@anthropic-ai/sdk/helpers/beta/json-schema');
const authMiddleware = require('../middleware/auth');
const { ValidationError } = require('../lib/todo-schema');
const {
  OUTPUT_SCHEMA, SYSTEM_PROMPT, validateRequest, buildUserMessage, normalizeSuggestions, createRateLimiter,
} = require('../lib/ai-subtasks');

const router = express.Router();
router.use(authMiddleware);

const MODEL = 'claude-opus-5-5';
const enabled = () => !!process.env.ANTHROPIC_API_KEY;
let client = null;
const getClient = () => (client ||= new Anthropic()); // ANTHROPIC_API_KEY 환경변수 사용

// 사용자당 1시간에 30번까지
const allow = createRateLimiter({ limit: 30, windowMs: 60 * 60 * 1000 });

// GET /api/ai/status — 화면에서 AI 버튼을 보일지 결정
router.get('/status', (_req, res) => res.json({ enabled: enabled() }));

// POST /api/ai/subtasks { title, notes, existing[] } → { subtasks: string[] }
router.post('/subtasks', async (req, res) => {
  if (!enabled()) return res.status(503).json({ message: 'AI 기능이 아직 설정되지 않았어요' });

  let input;
  try { input = validateRequest(req.body); }
  catch (err) { return res.status(400).json({ message: err.message }); }

  if (!allow(req.uid)) return res.status(429).json({ message: 'AI 추출은 1시간에 30번까지 쓸 수 있어요. 잠시 후 다시 시도해 주세요' });

  try {
    const response = await getClient().beta.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      // 안전 정책으로 거절되면 서버가 다른 모델로 자동 재시도
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      // 단순 추출 작업이라 낮은 effort로 충분 (Opus 5.5 기본값은 medium)
      output_config: { effort: 'low', format: betaJSONSchemaOutputFormat(OUTPUT_SCHEMA) },
      system: SYSTEM_PROMPT,
      messages: [{ role: 'user', content: buildUserMessage(input) }],
    });

    if (response.stop_reason === 'refusal') {
      return res.status(422).json({ message: 'AI가 이 메모를 처리하지 않았어요. 내용을 바꿔 다시 시도해 주세요' });
    }
    if (response.stop_reason === 'max_tokens' || !response.parsed_output) {
      console.error('[ai subtasks] 응답 형식 오류', response.stop_reason);
      return res.status(502).json({ message: 'AI 응답을 읽지 못했어요. 다시 시도해 주세요' });
    }

    const subtasks = normalizeSuggestions(response.parsed_output.subtasks, input.existing);
    console.log(`[ai subtasks] ${subtasks.length}개, in=${response.usage?.input_tokens} out=${response.usage?.output_tokens}`);
    res.json({ subtasks });
  } catch (err) {
    if (err instanceof ValidationError) return res.status(400).json({ message: err.message });
    if (err instanceof Anthropic.RateLimitError) {
      return res.status(429).json({ message: 'AI 사용량이 몰려 있어요. 잠시 후 다시 시도해 주세요' });
    }
    if (err instanceof Anthropic.AuthenticationError) {
      console.error('[ai subtasks] API 키 오류');
      return res.status(503).json({ message: 'AI 설정에 문제가 있어요 (API 키 확인 필요)' });
    }
    if (err instanceof Anthropic.APIError) {
      console.error('[ai subtasks] API 오류', err.status, err.message);
      return res.status(502).json({ message: 'AI 서버 오류가 났어요. 다시 시도해 주세요' });
    }
    console.error('[ai subtasks]', err.message);
    res.status(500).json({ message: 'AI 추출에 실패했어요' });
  }
});

module.exports = router;
