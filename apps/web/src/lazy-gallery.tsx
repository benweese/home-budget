import type { ComponentProps } from "preact";
import { useEffect, useState } from "preact/hooks";
import { LoadStatus } from "./components/LoadStatus.tsx";

type GalleryModule = typeof import("./Gallery.tsx");

/** `/gallery` is the developer's page: its script (every page state, with made-up data) is fetched only there. */
export function LazyGallery(props: ComponentProps<GalleryModule["Gallery"]>) {
	const [module, setModule] = useState<GalleryModule | undefined>(undefined);
	const [failed, setFailed] = useState(false);
	useEffect(() => {
		import("./Gallery.tsx").then(setModule, () => {
			setFailed(true);
		});
	}, []);
	if (module !== undefined) return <module.Gallery {...props} />;
	return (
		<LoadStatus
			state={failed ? "error" : "loading"}
			title="Couldn't load the gallery"
			message="Check the connection and try again."
			onRetry={() => {
				location.reload();
			}}
		/>
	);
}
