import { authenticate } from "../shopify.server";
import { handleRecommendationsRequest } from "../services/recommendations-endpoint.server";

export const loader = async ({ request }) => {
  return handleRecommendationsRequest({
    request,
    authenticateProxy: authenticate.public.appProxy,
  });
};
