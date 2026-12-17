import { describe, expect, it } from "vitest";
import { checkAvatarPicture } from "@home-budget/core";
import { PICTURE_JPEG, PICTURE_PNG, PICTURE_WEBP } from "../src/avatar-pictures.ts";

describe("the test pictures", () => {
	it("are good pictures by core's own check, 96 by 96", () => {
		for (const [picture, type] of [
			[PICTURE_PNG, "png"],
			[PICTURE_JPEG, "jpeg"],
			[PICTURE_WEBP, "webp"],
		] as const) {
			expect(checkAvatarPicture(picture)).toMatchObject({ ok: true, value: { type, width: 96, height: 96 } });
		}
	});
});
