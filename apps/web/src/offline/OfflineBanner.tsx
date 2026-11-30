import { Link, useLocation } from "react-router-dom";
import { useOnline } from "./register";
import { webOfflineSupported } from "./saved";
import "./offline.css";

/** A thin strip under the top bar while the device has no connection. */
export function OfflineBanner() {
  const online = useOnline();
  const { pathname } = useLocation();
  // The Saved page says it itself.
  if (online || pathname === "/saved") return null;
  return (
    <div className="bb-offline-banner" role="status">
      <span className="bb-offline-dot" aria-hidden />
      <span>
        You're offline. You can still read books saved on this device
        {webOfflineSupported() ? (
          <>
            {" "}
            (<Link to="/saved">Saved</Link>)
          </>
        ) : null}
        .
      </span>
    </div>
  );
}
