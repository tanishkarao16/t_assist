import { NextResponse } from 'next/server';
import { put } from '@vercel/blob';

export const runtime = 'nodejs';
export const maxDuration = 60;

interface JapanAIResponse {
  chatMessage?: string;
  message?: {
    content?: string;
  };
  sessionId?: string;
  status?: string;
}

export async function POST(request: Request) {
  console.log('\n========================================');
  console.log('🚀 JAPAN AI AGENT - Vercel Blob Upload');
  console.log('========================================\n');

  try {
    const contentType = request.headers.get('content-type') || '';
    
    if (!contentType.includes('multipart/form-data')) {
      return NextResponse.json(
        { error: 'Please send files using multipart/form-data' },
        { status: 400 }
      );
    }

    const formData = await request.formData();
    const audioFile = formData.get('audio') as File | null;
    const userPrompt = formData.get('message') as string | null;

    if (!audioFile) {
      return NextResponse.json(
        { error: 'No audio file provided' },
        { status: 400 }
      );
    }

    console.log('📎 File received:');
    console.log('  - Name:', audioFile.name);
    console.log('  - Type:', audioFile.type);
    console.log('  - Size:', (audioFile.size / 1024).toFixed(2), 'KB');

    console.log('\n☁️ Uploading to Vercel Blob...');

    // Upload to Vercel Blob
    const blob = await put(audioFile.name, audioFile, {
      access: 'public',
      addRandomSuffix: true,
    });

    const audioUrl = blob.url;
    console.log('✅ Uploaded to Vercel Blob!');
    console.log('🔗 Public URL:', audioUrl);

    // Send to Japan AI
    const prompt = userPrompt 
      ? `${userPrompt}\n\nAudio URL: ${audioUrl}`
      : `Please transcribe and summarize this audio: ${audioUrl}`;

    console.log('\n📡 Sending to Japan AI API...');
    console.log('  - Prompt:', prompt);

    const response = await fetch('https://api.japan-ai.co.jp/chat/v2', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${process.env.JAPAN_AI_API_KEY}`,
      },
      body: JSON.stringify({
        prompt: prompt,
        stream: false,
        model: 'gemini-2.0-flash-exp',
        agent_id: process.env.JAPAN_AI_AGENT_ID,
        project_id: process.env.JAPAN_AI_PROJECT_ID,
      }),
    });

    console.log('\n✅ Response status:', response.status);

    if (!response.ok) {
      const errorText = await response.text();
      console.error('❌ Error response:', errorText);
      return NextResponse.json(
        { error: `Japan AI API error: ${errorText}` },
        { status: response.status }
      );
    }

    const data = await response.json() as JapanAIResponse;
    console.log('\n📥 Response data:');
    console.log(JSON.stringify(data, null, 2));

    return NextResponse.json({
      response: data.chatMessage || data.message?.content || 'No response',
      sessionId: data.sessionId,
      status: data.status,
      audioUrl: audioUrl,
      blobUrl: blob.url,
    });

  } catch (error) {
    console.error('\n❌ Error:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Internal server error' },
      { status: 500 }
    );
  }
}
