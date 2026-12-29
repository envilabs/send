import "@fontsource-variable/inter/index.css";
import "../parts/styles.css";
import "./share.css";
import { createRoot } from "react-dom/client";
import { Share } from "./Share";

createRoot(document.getElementById("root")!).render(<Share />);
