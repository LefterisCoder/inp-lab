package dev.inplab.api;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.scheduling.annotation.EnableScheduling;

@SpringBootApplication
@EnableScheduling
public class InpLabApiApplication {
    public static void main(String[] args) {
        SpringApplication.run(InpLabApiApplication.class, args);
    }
}
