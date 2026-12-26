FROM maven:3.9-eclipse-temurin-21 AS build
WORKDIR /build

# Dependencies resolve in their own layer so source edits do not re-download them.
COPY pom.xml ./
RUN mvn -B -q dependency:go-offline

COPY src ./src
RUN mvn -B -q -DskipTests package

FROM eclipse-temurin:21-jre
# No health check tooling is installed on purpose: the image stays minimal and Compose
# waits on the API by polling /actuator/health from outside the container instead.
# Security fixes the base image has not picked up yet, and a service manager nothing uses.
RUN apt-get update && apt-get upgrade -y && rm -rf /var/lib/apt/lists/* /usr/bin/pebble
RUN useradd --system --uid 10001 --create-home appuser
WORKDIR /app
COPY --from=build /build/target/api-0.1.0.jar app.jar
USER appuser

EXPOSE 8080
ENTRYPOINT ["java", "-XX:MaxRAMPercentage=75", "-jar", "/app/app.jar"]
