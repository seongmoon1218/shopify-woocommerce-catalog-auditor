# Shopify & WooCommerce Catalog Auditor
# Apify base image: Node.js 22 (ships with the Apify CLI and npm)
FROM apify/actor-node:22

# Install dependencies first (better Docker layer caching)
COPY package*.json ./

RUN npm --quiet set progress=false \
 && npm install --omit=dev --omit=optional \
 && echo "Installed NPM packages:" \
 && (npm list --omit=dev --all || true) \
 && echo "Node.js version:" \
 && node --version \
 && echo "NPM version:" \
 && npm --version \
 && rm -r ~/.npm

# Copy the rest of the Actor source
COPY . ./

# src/main.js reads input from the default key-value store and writes to the dataset
CMD ["npm", "start", "--silent"]
