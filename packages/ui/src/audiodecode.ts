import { ALL_FORMATS, AudioBufferSink, BlobSource, Input } from "mediabunny";

export function isRawAac(blob: Blob): boolean {
  return /(?:aac|adts)/i.test(blob.type);
}

async function decodeWithMediabunny(blob: Blob, context: BaseAudioContext): Promise<AudioBuffer> {
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(blob) });
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track || !(await track.canDecode())) throw new Error("No decodable audio track was found.");
    const [duration, channels, sampleRate] = await Promise.all([
      track.computeDuration(),
      track.getNumberOfChannels(),
      track.getSampleRate(),
    ]);
    if (!Number.isFinite(duration) || duration <= 0 || channels < 1 || sampleRate < 1) {
      throw new Error("The audio track has invalid duration or format metadata.");
    }

    const output = context.createBuffer(channels, Math.max(1, Math.ceil(duration * sampleRate)), sampleRate);
    const sink = new AudioBufferSink(track);
    for await (const chunk of sink.buffers()) {
      const offset = Math.round(chunk.timestamp * sampleRate);
      const sourceStart = Math.max(0, -offset);
      const targetStart = Math.max(0, offset);
      const frames = Math.min(chunk.buffer.length - sourceStart, output.length - targetStart);
      if (frames <= 0) continue;
      for (let channel = 0; channel < Math.min(channels, chunk.buffer.numberOfChannels); channel++) {
        output.getChannelData(channel).set(
          chunk.buffer.getChannelData(channel).subarray(sourceStart, sourceStart + frames),
          targetStart,
        );
      }
    }
    return output;
  } finally {
    input.dispose();
  }
}

async function decodeRawAac(blob: Blob, context: BaseAudioContext): Promise<AudioBuffer> {
  const { AACDecoder } = await import("@wasm-audio-decoders/aac");
  const decoder = new AACDecoder();
  try {
    await decoder.ready;
    const decoded = await decoder.decodeFile(new Uint8Array(await blob.arrayBuffer()));
    if (!decoded.samplesDecoded || !decoded.channelData.length || !decoded.sampleRate) {
      throw new Error("The AAC file contains no decodable audio.");
    }
    const output = context.createBuffer(decoded.channelData.length, decoded.samplesDecoded, decoded.sampleRate);
    decoded.channelData.forEach((channel, i) => {
      output.getChannelData(i).set(channel.subarray(0, decoded.samplesDecoded));
    });
    return output;
  } finally {
    decoder.free();
  }
}

/** Decode audio with Web Audio, then container-aware and raw AAC fallbacks. */
export async function decodeAudioBlob(blob: Blob, context: BaseAudioContext): Promise<AudioBuffer> {
  try {
    return await context.decodeAudioData(await blob.arrayBuffer());
  } catch {
    try {
      return await decodeWithMediabunny(blob, context);
    } catch (error) {
      if (!isRawAac(blob)) throw error;
      return decodeRawAac(blob, context);
    }
  }
}

export function audioBufferToWav(buffer: AudioBuffer): Blob {
  const channels = buffer.numberOfChannels, dataLength = buffer.length * channels * 2;
  const file = new ArrayBuffer(44 + dataLength), view = new DataView(file);
  const text = (offset: number, value: string) => { for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i)); };
  text(0, "RIFF"); view.setUint32(4, 36 + dataLength, true); text(8, "WAVE");
  text(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
  view.setUint16(22, channels, true); view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * channels * 2, true); view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true); text(36, "data"); view.setUint32(40, dataLength, true);
  const samples = Array.from({ length: channels }, (_, i) => buffer.getChannelData(i));
  let offset = 44;
  for (let frame = 0; frame < buffer.length; frame++) {
    for (let channel = 0; channel < channels; channel++) {
      const sample = Math.max(-1, Math.min(1, samples[channel][frame]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }
  return new Blob([file], { type: "audio/wav" });
}
