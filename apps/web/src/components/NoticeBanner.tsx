import { Banner, type BannerTone } from "./Banner.tsx";

/**
 * A page's answer to a press: its tone comes from the page's own table by kind, and a kind with no tone (work still
 * going) is a quiet line in the page's own class, not a banner.
 * Draw it inside a `role="status"` box that is already on the page, so its words are announced.
 */
export function NoticeBanner<Kind extends string>({
	notice,
	tones,
	workingClass,
}: {
	notice: { readonly kind: Kind; readonly title: string; readonly lines?: readonly string[] };
	tones: Readonly<Record<Kind, BannerTone | undefined>>;
	workingClass: string;
}) {
	const tone = tones[notice.kind];
	if (tone === undefined) return <p class={workingClass}>{notice.title}</p>;
	return (
		<Banner tone={tone} title={notice.title}>
			{notice.lines?.map((line) => (
				<p key={line}>{line}</p>
			))}
		</Banner>
	);
}
