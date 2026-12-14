import { GATEWAY_REQUEST_MAX_BYTES } from "./gateway.ts";
import {
	GATEWAY_CHUNK_BYTES,
	type GatewayChunkFrame,
	type GatewayRequestFrame,
} from "./gateway-channel.ts";
import { OFFLINE_DOMAIN_PROFILE } from "./store.ts";

export type RunnerFrame =
	| { version: 1; type: "ready"; seq: 1 }
	| GatewayChunkFrame
	| GatewayRequestFrame
	| {
			version: 1;
			type: "candidate-proposed";
			seq: number;
			path: "candidate.txt";
			sha256: string;
	  };

// Gateway envelopes (128 KiB assembled bodies in <=frame-sized chunks)
// are accounted separately from the cumulative control-frame budget.
const GATEWAY_ENVELOPE_MAX_BYTES =
	(Math.ceil(GATEWAY_REQUEST_MAX_BYTES / GATEWAY_CHUNK_BYTES) + 1) *
	(OFFLINE_DOMAIN_PROFILE.maxFrameBytes + 1);
const GATEWAY_CALL_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const GATEWAY_OPERATION = /^[a-z][a-z0-9.:_-]{0,127}$/;

/** Private non-TTY Docker output; validated proposals are not verified completion. */
export class RunnerOutput {
	private readonly header = Buffer.alloc(8);
	private readonly line = Buffer.alloc(OFFLINE_DOMAIN_PROFILE.maxFrameBytes);
	private headerUsed = 0;
	private lineUsed = 0;
	private remaining = 0;
	private controlBytes = 0;
	private gatewayBytes = 0;
	private candidateReceived = false;
	private sequence = 0;
	private poisoned = false;
	private closed = false;

	private fail(): never {
		this.poisoned = true;
		this.header.fill(0);
		this.line.fill(0);
		throw new Error("runner-output:invalid");
	}

	private frame(): RunnerFrame {
		const value: unknown = JSON.parse(
			new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
				this.line.subarray(0, this.lineUsed - 1),
			),
		);
		if (!value || typeof value !== "object" || Array.isArray(value))
			return this.fail();
		const v = value as Record<string, unknown>;
		if (v.version !== 1 || v.seq !== this.sequence + 1) return this.fail();
		const keys = Object.keys(v);
		if (
			this.sequence === 0 &&
			v.type === "ready" &&
			keys.length === 3 &&
			keys.every((key) => ["version", "type", "seq"].includes(key))
		) {
			this.sequence = 1;
			this.controlBytes += this.lineUsed;
			if (this.controlBytes > OFFLINE_DOMAIN_PROFILE.maxOutputBytes)
				return this.fail();
			return { version: 1, type: "ready", seq: 1 };
		}
		if (
			this.sequence >= 1 &&
			v.type === "gateway-chunk" &&
			typeof v.callId === "string" &&
			GATEWAY_CALL_ID.test(v.callId) &&
			Number.isSafeInteger(v.index) &&
			(v.index as number) >= 0 &&
			typeof v.data === "string" &&
			/^[A-Za-z0-9+/]+={0,2}$/.test(v.data) &&
			keys.length === 6 &&
			keys.every((key) =>
				["version", "type", "seq", "callId", "index", "data"].includes(key),
			)
		) {
			this.sequence++;
			this.gatewayBytes += this.lineUsed;
			if (this.gatewayBytes > GATEWAY_ENVELOPE_MAX_BYTES) return this.fail();
			return {
				version: 1,
				type: "gateway-chunk",
				seq: this.sequence,
				callId: v.callId,
				index: v.index as number,
				data: v.data,
			};
		}
		if (
			this.sequence >= 1 &&
			v.type === "gateway-request" &&
			typeof v.callId === "string" &&
			GATEWAY_CALL_ID.test(v.callId) &&
			typeof v.operationId === "string" &&
			GATEWAY_OPERATION.test(v.operationId) &&
			Number.isSafeInteger(v.chunks) &&
			(v.chunks as number) >= 1 &&
			(v.chunks as number) <= 64 &&
			Number.isSafeInteger(v.totalBytes) &&
			(v.totalBytes as number) >= 1 &&
			(v.totalBytes as number) <= GATEWAY_REQUEST_MAX_BYTES &&
			typeof v.requestHash === "string" &&
			/^[a-f0-9]{64}$/.test(v.requestHash) &&
			keys.length === 8 &&
			keys.every((key) =>
				[
					"version",
					"type",
					"seq",
					"callId",
					"operationId",
					"chunks",
					"totalBytes",
					"requestHash",
				].includes(key),
			)
		) {
			this.sequence++;
			this.gatewayBytes += this.lineUsed;
			if (this.gatewayBytes > GATEWAY_ENVELOPE_MAX_BYTES) return this.fail();
			return {
				version: 1,
				type: "gateway-request",
				seq: this.sequence,
				callId: v.callId,
				operationId: v.operationId,
				chunks: v.chunks as number,
				totalBytes: v.totalBytes as number,
				requestHash: v.requestHash,
			};
		}
		if (
			this.sequence >= 1 &&
			!this.candidateReceived &&
			v.type === "candidate-proposed" &&
			v.path === "candidate.txt" &&
			typeof v.sha256 === "string" &&
			/^[a-f0-9]{64}$/.test(v.sha256) &&
			keys.length === 5 &&
			keys.every((key) =>
				["version", "type", "seq", "path", "sha256"].includes(key),
			)
		) {
			this.sequence++;
			this.candidateReceived = true;
			this.controlBytes += this.lineUsed;
			if (this.controlBytes > OFFLINE_DOMAIN_PROFILE.maxOutputBytes)
				return this.fail();
			return {
				version: 1,
				type: "candidate-proposed",
				seq: this.sequence,
				path: "candidate.txt",
				sha256: v.sha256,
			};
		}
		return this.fail();
	}

	push(chunk: Uint8Array): RunnerFrame[] {
		try {
			if (this.poisoned || this.closed || !(chunk instanceof Uint8Array))
				return this.fail();
			const frames: RunnerFrame[] = [];
			let offset = 0;
			while (offset < chunk.length) {
				if (this.candidateReceived) return this.fail();
				if (!this.remaining) {
					const size = Math.min(8 - this.headerUsed, chunk.length - offset);
					this.header.set(
						chunk.subarray(offset, offset + size),
						this.headerUsed,
					);
					this.headerUsed += size;
					offset += size;
					if (this.headerUsed < 8) continue;
					const length = this.header.readUInt32BE(4);
					if (
						this.header[0] !== 1 ||
						this.header[1] ||
						this.header[2] ||
						this.header[3] ||
						!length ||
						length > OFFLINE_DOMAIN_PROFILE.maxFrameBytes
					)
						return this.fail();
					this.headerUsed = 0;
					this.remaining = length;
					continue;
				}
				this.line[this.lineUsed++] = chunk[offset++]!;
				this.remaining--;
				if (this.line[this.lineUsed - 1] === 10) {
					frames.push(this.frame());
					this.lineUsed = 0;
				} else if (this.lineUsed === this.line.length) return this.fail();
			}
			return frames;
		} catch {
			return this.fail();
		}
	}

	finish(): void {
		if (
			this.poisoned ||
			this.closed ||
			!this.candidateReceived ||
			this.headerUsed ||
			this.remaining ||
			this.lineUsed
		)
			this.fail();
		this.closed = true;
	}
}

export function encodeRunnerCommand(type: "start" | "stop"): Uint8Array {
	if (type !== "start" && type !== "stop")
		throw new Error("runner-command:invalid");
	return new TextEncoder().encode(JSON.stringify({ version: 1, type }) + "\n");
}
