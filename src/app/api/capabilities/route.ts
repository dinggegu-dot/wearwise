import { aiAvailable } from '@/modules/recognition/infrastructure/ai-provider';
export async function GET() {
  const available = aiAvailable();
  const background = Boolean(process.env.OPENROUTER_API_KEY && process.env.OPENROUTER_BACKGROUND_MODEL);
  return Response.json({ background:{ available:background }, recommendation: { engine: available ? 'cloud' : 'local' }, recognition:{available,...(!available ? {reason:'图片识别暂未配置，可手动录入。'} : {})} });
}
