import type { ComponentProps } from "preact";
import { useEffect, useState } from "preact/hooks";

type GalleryModule = typeof import("./Gallery.tsx");

/** `/gallery` is the developer's page: its script (every page state, with made-up data) is fetched only there. */
export function LazyGallery(props: ComponentProps<GalleryModule["Gallery"]>) {
	const [module, setModule] = useState<GalleryModule | undefined>(undefined);
	useEffect(() => {
		void import("./Gallery.tsx").then(setModule);
	}, []);
	return module === undefined ? null : <module.Gallery {...props} />;
}
