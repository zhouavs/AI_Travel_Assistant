import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { v4 as uuidv4 } from "uuid";

import { parsePlanPayload, planTrip } from "@/lib/ai/planner";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const payload = parsePlanPayload(await request.json());
    const itinerary = await planTrip(payload.tripRequest);

    return NextResponse.json({
      tripId: uuidv4(),
      itinerary,
    });
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          error: error.issues[0]?.message ?? "请求参数不合法",
        },
        { status: 400 },
      );
    }

    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "生成行程失败，请稍后重试",
      },
      { status: 500 },
    );
  }
}
